require 'spec_helper'

# Lessons are removed by unassigning them (Api::LessonsController#unassign). There was a destroy
# action that could never succeed: it read params['lesson_id'] while this route passes :id, Lesson
# grants no 'delete' permission (app/models/lesson.rb add_permissions), and it never destroyed the
# record. Deleting a lesson row would also leave its id in every assigned user's and organization's
# settings['lessons']. The route is gone so nothing can reach that half-built path.
describe "Lesson routes" do
  it "does not route DELETE to a lessons destroy action" do
    expect(delete: '/api/v1/lessons/1_1').not_to route_to(controller: 'api/lessons', action: 'destroy', id: '1_1')
  end

  it "still routes the lesson actions the app uses" do
    expect(get: '/api/v1/lessons/1_1').to route_to(controller: 'api/lessons', action: 'show', id: '1_1')
    expect(put: '/api/v1/lessons/1_1').to route_to(controller: 'api/lessons', action: 'update', id: '1_1')
    expect(post: '/api/v1/lessons/1_1/unassign').to route_to(controller: 'api/lessons', action: 'unassign', lesson_id: '1_1')
  end
end
