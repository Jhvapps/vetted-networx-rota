# Vetted Networx Rota

A staff rota for hospitality sites: logins, one shared database, and rules checked on the server. **Invented staff only for now.** © Vetted Networx Ltd. All rights reserved. No licence is given to copy or use this code.

- **Start:** `npm install`, then `npm start`. Needs Node 22 or newer. Open http://localhost:4178
- **Sign in (test):** tap Owner, Manager or Staff on the sign-in page. Or use a code: owner@example.com, manager@example.com or ben@example.com. The code shows at http://localhost:4178/test-mail. No email is really sent
- **Test:** `npm test`
- **Start again with fresh sample data:** stop it, delete the `live/.data` folder, start it

## Who can do what
- **Owner:** everything, plus sites, roles, logins and the record of changes
- **Manager:** their own sites only. Sees pay for their own staff. Cannot change their own pay or approve their own hours or requests
- **Staff:** their own shifts, pay and hours. Pick up open shifts at their own site, pass a shift on, ask for time off, clock in and out

Shifts go to each site's own staff only.

**Companies are kept apart.** Every record belongs to one company, and the database itself refuses to show or change another company's, whatever the app asks for. Someone who works for two companies picks one at sign-in and only sees that one. `live/company.test.js` tries to break in and must fail.

## Employee details, payroll and sales (added 31 December 2026)
- **Employee details:** Settings, Employees. The fields HMRC asks an employer for, plus bank and emergency contact. One at a time, or a whole list by CSV or paste
- **Documents:** P45, P60, starter checklist, contract, right to work. PDF, JPG or PNG up to 5 MB. Staff download their own. The app stores a P45 but does not read it
- **Who sees them:** payroll details and documents, the owner and that person only. Managers see phone and emergency contact for their own staff
- **Locked:** payroll details and documents are encrypted. The key is the file `.vault-key`. **Lose it and they cannot be read.** Never commit it
- **Payroll report:** Settings, Payroll. Pick dates and a site. Pay by person and site, holiday to pay, new starters, and what to check first. Print, save as PDF or download as CSV
- **Files for BrightPay:** hours, new starters, all employees, plus shift detail. Hours headings are copied from BrightPay's own template. Employee headings are the field names in its help pages. **Not yet tried in BrightPay itself**
- **Limits:** approved hours at current hourly pay, so a pay rise part way through a period needs a manual check. Hours approved after a file is sent are not flagged. No tax, National Insurance, pension or holiday pay sums, and nothing goes to HMRC
- **Sales:** type them in, upload files, paste cells from Google Sheets or Excel, or connect an agent
- **Sales files:** CSV, Excel (.xlsx), PDF, scans and photos (JPG, PNG and anything else the browser can open). Several PDFs and photos at once, up to 20. A spreadsheet goes on its own
- **How PDFs and photos are read:** on the person's own device, with pdf.js and Tesseract served by this app. No outside service, no cost, and the file is not kept. Figures always go to a check screen first. It warns about skipped days, totals that do not add up, print that was hard to read, and figures it would replace
- **Limits:** tested on made-up files only. Handwriting and crumpled or faded receipts will be poor. iPhone HEIC photos open in Safari but not in most other browsers. Old .xls files need saving as .xlsx
- **Agent link (MCP):** Settings, AI agents. Works with Claude Code, Codex or any agent that speaks MCP. Address `/mcp`, one key per agent
- **On or off:** off until the owner switches it on, and only for the sites ticked. Switching it off stops every agent at once
- **Founding sites only:** set by Vetted Networx in the database, `update companies set founding = true where id = '...'`. A customer cannot grant it to themselves, and everyone else never sees the page
- **Agents can:** read, add, change and remove sales and draft shifts, and see staff names, roles and contract hours
- **Agents cannot:** see pay, payroll details, documents, phone numbers or logins, add or remove staff, publish, or touch a published shift. Removed data has no undo button, but the old figures stay in the record of changes
- **Tested with:** Claude Code's own connect command. The Codex steps follow its documentation and are not yet tried in Codex

## Online demo
Runs on Vercel from this folder. `live/demo.js` puts it behind one password and a notice people have to agree to, and starts with fresh invented staff, kept in memory only, so changes are wiped from time to time. Set `DEMO_PASSWORD` (12 characters or more) and `DEMO_SECRET` (32 or more) in Vercel, never in this repo. The agent link does not work on the demo.

## Files
The files below are in `live/`, apart from `logic.js` (rota rules), `styles.css` and `sample.js` (invented staff).

`fields.js` what a record holds. `records.js` records, documents, uploads, payroll file. `mcp.js` agent link. `schema-2.sql` their tables and access rules. `schema-3.sql` founding companies and the agent switch.
`schema.sql` database and its access rules. `store.js` reads and saves. `actions.js` every action and who may do it. `server.js` sign-in and web server. `dev.js` runs it here. `public/` screens. `demo.js` the online demo.

## Not done yet
- Real email sending, hosting, backups
- Independent security check
- Marking someone as left, chat, sending pay to payroll software, direct till links, reading a live Google Sheet by its link
- One email can only sign in to one company
- Rostered hours do not allow for the clocks changing. Clocked hours do
