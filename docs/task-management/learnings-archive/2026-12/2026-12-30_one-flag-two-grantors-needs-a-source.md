**A permission flag that two sources can set cannot be taken back by one of them unless the source is recorded.**

A supervision link had one `edit_permission` flag, set both by a direct grant and by a classroom. Removing the
classroom could not tell whose edit it was, so it stayed. The link now records whether edit was ever given directly,
and unknown keeps the access. Record the source before the code that overwrites the evidence runs: the same method
rewrites `origin`. When a permission depends on another record, also touch the record whose `updated_at` keys the
permission cache, or the old answer lasts up to 30 minutes (`app/models/concerns/supervising.rb`, `record_direct_edit`).
