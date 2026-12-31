Handwritten GitLab REST (v4) answers for `test/gitlab.test.mjs`, shaped from GitLab's API documentation
(merge requests, pipeline jobs, merge request approvals). Only the fields the plugin reads, plus a few it
must ignore. They were not recorded from a live server: the plugin is untested against one.

Dates are relative: the test replaces `NOW-<hours>h` with a time that many hours before the test runs.
