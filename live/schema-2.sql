-- Employee records, documents and links for agents. Payroll details and documents are locked (encrypted) before they get here.
create table contacts (company_id text not null, person_id text not null, data jsonb not null, primary key (company_id, person_id), foreign key (company_id, person_id) references people);
create table payroll (company_id text not null, person_id text not null, locked text not null, primary key (company_id, person_id), foreign key (company_id, person_id) references people);
create table docs (company_id text not null, id text not null, person_id text not null, kind text not null, name text not null, type text not null, size int not null, at timestamptz not null, by_email text not null, locked bytea not null, primary key (company_id, id), foreign key (company_id, person_id) references people);
create table agent_keys (company_id text not null references companies, id text not null, name text not null, hash text not null unique, made timestamptz not null, used timestamptz, primary key (company_id, id));

do $$ declare t text; begin
  foreach t in array array['contacts','payroll','docs','agent_keys'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy company on %I to rota_app using (company_id = current_setting(''app.company'', true)) with check (company_id = current_setting(''app.company'', true))', t);
    execute format('grant select, insert, update, delete on %I to rota_app', t);
  end loop;
  -- Payroll details and documents: the owner, and the person they are about. Only the owner can change them.
  foreach t in array array['payroll','docs'] loop
    execute format('create policy owner_or_self on %I as restrictive for select to rota_app using (current_setting(''app.role'', true) = ''owner'' or person_id = current_setting(''app.person'', true))', t);
    execute format('create policy owner_adds on %I as restrictive for insert to rota_app with check (current_setting(''app.role'', true) = ''owner'')', t);
    execute format('create policy owner_edits on %I as restrictive for update to rota_app using (current_setting(''app.role'', true) = ''owner'')', t);
    execute format('create policy owner_drops on %I as restrictive for delete to rota_app using (current_setting(''app.role'', true) = ''owner'')', t);
  end loop;
end $$;
create policy owner_only on agent_keys as restrictive to rota_app using (current_setting('app.role', true) = 'owner');
-- Phone and emergency contact: also the managers of the sites that person works at.
create policy contact_who on contacts as restrictive to rota_app using (
  current_setting('app.role', true) = 'owner' or (current_setting('app.role', true) = 'staff' and person_id = current_setting('app.person', true))
  or (current_setting('app.role', true) = 'manager' and exists (select 1 from people p where p.company_id = contacts.company_id and p.id = contacts.person_id and p.sites && string_to_array(current_setting('app.sites', true), ','))));
