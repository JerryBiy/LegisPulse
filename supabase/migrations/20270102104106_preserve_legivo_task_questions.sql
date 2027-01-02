-- One 680-character finding plus the bill, page, document and action label.
-- Deadline reviews copy the task title verbatim. Other review limits stay the same.
alter table pulse.wf_tasks
  drop constraint wf_tasks_title_check,
  add constraint wf_tasks_title_check check (length(trim(title)) between 1 and 800);
alter table pulse.wf_reviews
  drop constraint wf_reviews_title_check,
  add constraint wf_reviews_title_check check (
    length(trim(title)) between 1 and (case when kind = 'deadline' then 800 else 250 end)
  );
