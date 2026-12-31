# Ending a connection must end the access it granted

When one relationship grants access through another record (a school link that puts a student in classrooms), put the cleanup in the one method every explicit ending goes through, not in one caller. Here only one branch of the school's own removal cleaned up, so three other endings kept the classrooms.

Do that cleanup right after the commit, not in a queued job, when the ending also removes what a retry needs. A lost job would leave the access with no way to ask again.

A cleanup that loops over every room must skip rooms the person was never in. Visiting them can remove a link that something else created.
