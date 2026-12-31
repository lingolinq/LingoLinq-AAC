class Api::SoundsController < ApplicationController
  include RemoteUploader
  before_action :require_api_token, :except => [:upload_success]

  def index
    user = User.find_by_path(params['user_id'])
    return unless exists?(user, params['user_id'])
    return unless allowed?(user, 'supervise')
    # TODO: sharding
    sounds = ButtonSound.where(:user_id => user.id).order('id DESC')
    render json: JsonApi::Sound.paginate(params, sounds, :transcription_blocked => !!ButtonSound.transcription_block(user))
  end
  
  def create
    sound_data = params['sound']
    sound_data = sound_data.permit! if sound_data.is_a?(ActionController::Parameters)
    user = @api_user
    # Nested sound[user_id] is not rewritten by replace_helper_params (that only
    # rewrites top-level id / *_id). Frontend often sends 'self' (or a blank
    # string from an unset attr); find_by_path('self') looks up user_name and
    # 404s. Match boards#create's for_user_id == 'self' handling.
    uid = sound_data && sound_data['user_id'].to_s.strip
    if uid.present?
      if uid == 'self'
        user = @api_user
      else
        user = User.find_by_path(uid)
        return unless exists?(user, uid)
      end
      return unless allowed?(user, 'supervise')
    end
    sound = ButtonSound.process_new(sound_data, {:user => user, :remote_upload_possible => true})
    if !sound || sound.errored?
      api_error(400, {error: "sound creation failed", errors: sound && sound.processing_errors})
    else
      ensure_upload_form_available!(sound)
      render json: JsonApi::Sound.as_json(sound, :wrapper => true, :permissions => @api_user, :upload_form => true).to_json
    end
  end
  
  def import
    # Whose recordings the zip is for. Only a request that names no one (older installed apps) means the
    # signed-in user: a blank or unknown id is refused, or the zip would land in the wrong account.
    # `edit` as well as create's `supervise`, because the import can overwrite the person's existing sounds
    # (ButtonSound.import_for). The client repeats user_id on the second request, so both are checked.
    user = @api_user
    if params.key?('user_id')
      user = User.find_by_path(params['user_id'])
      return unless exists?(user, params['user_id'])
      return unless allowed?(user, 'supervise') && allowed?(user, 'edit')
    end
    if params['url']
      # Only the importer's own upload (the URL the no-url branch below hands out): the worker
      # downloads and unpacks whatever this names.
      unless Uploader.valid_import_upload_url?(params['url'].to_s, @api_user.global_id, :sounds)
        return api_error(400, { error: 'invalid import URL' })
      end
      progress = Progress.schedule(ButtonSound, :import_for, user.global_id, params['url'], for_user: @api_user)
      render json: JsonApi::Progress.as_json(progress, :wrapper => true).to_json
    else
      remote_path = "imports/sounds/#{@api_user.global_id}/upload-#{GoSecure.nonce('filename')}.zip"
      content_type = "application/zip"
      params = Uploader.client_upload_params(remote_path, content_type)
      url = params[:upload_url] + remote_path
      params[:success_url] = "/api/v1/sounds/imports?user_id=#{CGI.escape(user.global_id)}&url=#{CGI.escape(url)}"
      render json: {'remote_upload' => params}.to_json
    end
  end
  
  def show
    sound = ButtonSound.find_by_path(params['id'])
    return unless exists?(sound, params['id'])
    return unless allowed?(sound, 'view')
    # Anyone may view a sound by id; only someone who can supervise its owner learns that the
    # owner's account blocks transcription (the same permission index requires).
    owner = sound.user
    blocked = !!(owner && owner.allows?(@api_user, 'supervise', api_permission_scopes) && ButtonSound.transcription_block(owner))
    render json: JsonApi::Sound.as_json(sound, :wrapper => true, :permissions => @api_user, :transcription_blocked => blocked).to_json
  end
  
  def update
    sound = ButtonSound.find_by_path(params['id'])
    return unless exists?(sound, params['id'])
    return unless allowed?(sound, 'edit')
    sound_update = params['sound']
    sound_update = sound_update.permit! if sound_update.is_a?(ActionController::Parameters)
    if sound.process(sound_update)
      render json: JsonApi::Sound.as_json(sound, :wrapper => true, :permissions => @api_user).to_json
    else
      api_error(400, {error: "sound update failed", errors: sound.processing_errors})
    end
  end
  
  def destroy
    sound = ButtonSound.find_by_path(params['id'])
    return unless exists?(sound, params['id'])
    return unless allowed?(sound, 'edit')
    if sound.destroy
      render json: JsonApi::Sound.as_json(sound, :wrapper => true, :permissions => @api_user).to_json
    else
      api_error(400, {error: "sound deletion failed"})
    end
    # delete the sound, any board connections, and remove it from s3
  end
end
