-- Pause déjeuner : retirée du temps compté par les chronomètres (null = pas de pause).
alter table agency_settings
  add column lunch_start smallint default 720,  -- 12:00
  add column lunch_end   smallint default 780;  -- 13:00
alter table agency_settings
  add constraint lunch_range check (
    (lunch_start is null and lunch_end is null) or
    (lunch_start is not null and lunch_end is not null and lunch_start < lunch_end
     and lunch_start >= work_day_start and lunch_end <= work_day_end));
