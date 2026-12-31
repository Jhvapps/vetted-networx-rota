-- The agent link: which companies may use it, whether it is on, and for which sites.
-- founding is set by Vetted Networx, straight in the database. The app has no access to companies, so nobody can grant it to themselves.
alter table companies add column founding boolean not null default false;
-- No row means off.
create table agent_access (company_id text primary key references companies, "on" boolean not null, sites text[] not null);
alter table agent_access enable row level security;
create policy company on agent_access to rota_app using (company_id = current_setting('app.company', true)) with check (company_id = current_setting('app.company', true));
create policy owner_only on agent_access as restrictive to rota_app using (current_setting('app.role', true) = 'owner');
grant select, insert, update on agent_access to rota_app;
