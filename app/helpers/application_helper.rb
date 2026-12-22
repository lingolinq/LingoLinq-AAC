module ApplicationHelper
  def pretty_loader
    request.path == '/' && ((@domain_overrides || {})['settings'] || {})['full_domain']
  end

  def app_name
    ((@domain_overrides || {})['settings'] || {})['app_name'] || ENV['APP_NAME'] || 'LingoLinq'
  end

  # The Dev and Staging web hosts label the browser tab and the installed app (layouts/application.html.erb,
  # OfflineShell.manifest). All three environments run RAILS_ENV=production and Dev and Staging share
  # deploy settings, so the public request host decides. Nil everywhere else, production included.
  ENVIRONMENT_TAB_LABELS = {
    'dev.lingolinq.com' => 'DEV',
    'staging.lingolinq.com' => 'STAGING'
  }.freeze

  def environment_tab_label
    ENVIRONMENT_TAB_LABELS[request.host]
  end
  
  def crawler?
    pattern = /(googlebot|bingbot|baidu|msnbot)/
    !!(request.user_agent && request.user_agent.match(pattern))
  end
end
