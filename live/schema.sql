-- One Postgres database, many companies. Every row says which company it belongs to.
-- The app reads and writes as rota_app, which the policies below hold to one company at a time.

create table companies (id text primary key, name text not null);

-- Sign-in. rota_app has no access to these two.
create table login_codes (id bigint generated always as identity primary key, email text not null, hash text not null, made timestamptz not null, expires timestamptz not null, tries int not null default 0);
create index on login_codes (email, made);
create table sessions (hash text primary key, company_id text not null references companies, email text not null, expires timestamptz not null);

create table sites (company_id text not null references companies, id text not null, name text not null, target numeric not null default 25, pos int not null, primary key (company_id, id));
create table roles (company_id text not null references companies, name text not null, pos int not null, primary key (company_id, name));
create table people (company_id text not null references companies, id text not null, name text not null, roles text[] not null, sites text[] not null, contract numeric not null, allow numeric not null, off int[] not null, primary key (company_id, id));
create table pay (company_id text not null, person_id text not null, rate numeric not null check (rate >= 0), primary key (company_id, person_id), foreign key (company_id, person_id) references people);
create table members (company_id text not null references companies, email text not null check (email = lower(email)), role text not null check (role in ('owner', 'manager', 'staff')), sites text[] not null, person_id text, primary key (company_id, email), unique (company_id, person_id), foreign key (company_id, person_id) references people);
create table shifts (company_id text not null, id text not null, site text not null, role text not null, date date not null, "start" text not null, "end" text not null, brk int not null check (brk >= 0), pid text, live boolean not null, offer int not null, note text not null, rev int not null default 1, primary key (company_id, id), foreign key (company_id, site) references sites, foreign key (company_id, role) references roles, foreign key (company_id, pid) references people);
create index on shifts (company_id, date);
create table requests (company_id text not null, id text not null, type text not null check (type in ('claim', 'handover', 'leave')), sid text, pid text not null, "to" text, "from" date, until date, days numeric, note text not null, st text not null, primary key (company_id, id), foreign key (company_id, pid) references people);
-- Clock-ins are exact moments, so the nights the clocks change are paid correctly.
create table clock_ins (company_id text not null, id text not null, sid text not null, pid text not null, in_at timestamptz not null, out_at timestamptz, ok boolean not null, primary key (company_id, id), unique (company_id, sid), foreign key (company_id, sid) references shifts, foreign key (company_id, pid) references people, check (out_at is null or out_at > in_at));
create unique index one_open_clock_in on clock_ins (company_id, pid) where out_at is null;
create table sales (company_id text not null, site text not null, date date not null, forecast numeric, actual numeric, primary key (company_id, site, date), foreign key (company_id, site) references sites);
create table groups (company_id text not null references companies, id text not null, name text not null, people text[] not null, primary key (company_id, id));
create table templates (company_id text not null, id text not null, name text not null, site text not null, shifts jsonb not null, primary key (company_id, id), foreign key (company_id, site) references sites);
create table news (company_id text not null references companies, id text not null, site text not null, date date not null, text text not null, primary key (company_id, id));
create table changes (company_id text not null references companies, id bigint generated always as identity, at timestamptz not null, email text not null, action text not null, detail jsonb not null, primary key (company_id, id));

create role rota_app nologin;
grant usage on schema public to rota_app;

do $$ declare t text; begin
  foreach t in array array['sites','roles','people','pay','members','shifts','requests','clock_ins','sales','groups','templates','news','changes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy company on %I to rota_app using (company_id = current_setting(''app.company'', true)) with check (company_id = current_setting(''app.company'', true))', t);
    if t <> 'changes' then execute format('grant select, insert, update, delete on %I to rota_app', t); end if;
  end loop;
end $$;

-- Pay: owners see all of it, managers see their own sites' staff, staff see only their own and cannot change it.
create policy pay_read on pay as restrictive for select to rota_app using (
  current_setting('app.role', true) = 'owner' or person_id = current_setting('app.person', true)
  or (current_setting('app.role', true) = 'manager' and exists (select 1 from people p where p.company_id = pay.company_id and p.id = pay.person_id and p.sites && string_to_array(current_setting('app.sites', true), ','))));
create policy pay_add on pay as restrictive for insert to rota_app with check (current_setting('app.role', true) in ('owner', 'manager'));
create policy pay_edit on pay as restrictive for update to rota_app using (current_setting('app.role', true) in ('owner', 'manager'));
create policy pay_drop on pay as restrictive for delete to rota_app using (current_setting('app.role', true) = 'owner');
-- Logins: only an owner can add, change or remove one.
create policy member_add on members as restrictive for insert to rota_app with check (current_setting('app.role', true) = 'owner');
create policy member_edit on members as restrictive for update to rota_app using (current_setting('app.role', true) = 'owner');
create policy member_drop on members as restrictive for delete to rota_app using (current_setting('app.role', true) = 'owner');
-- The record of changes can be added to, never edited. Only an owner can read it.
grant insert on changes to rota_app; grant select on changes to rota_app;
create policy changes_read on changes as restrictive for select to rota_app using (current_setting('app.role', true) = 'owner');
