-- Heures ouvrées de l'agence : utilisées par les chronomètres des tâches
-- (seul le temps compris entre le début et la fin de journée, du lundi au vendredi hors jours fériés, est compté).
alter table agency_settings
  add column work_day_start smallint not null default 480,  -- minutes depuis minuit (480 = 08:00)
  add column work_day_end   smallint not null default 1020; -- 1020 = 17:00
alter table agency_settings
  add constraint work_day_range check (work_day_start >= 0 and work_day_end <= 1440 and work_day_start < work_day_end);
