# VacciTrack

A Vercel-ready animal vaccination monitoring dashboard built with Next.js, TypeScript, Tailwind CSS, and Supabase.

See [VacciTrack system documentation](docs/vaccitrack-system.md) for the ERD, DFDs, architecture, IPOO, objective views, and security model.

## Contributing

Push changes to the `staging` branch and open a pull request into `master`. Merge it from GitHub once reviewed — this keeps deploys triggered by the repo owner's own merge.

## Local setup

1. Install Node.js 20 or later.
2. Install dependencies:

```bash
npm install
```

3. Create a Supabase project at [supabase.com](https://supabase.com).
4. Open the Supabase SQL Editor and run `supabase/schema.sql`.
5. Copy `.env.example` to `.env.local` and add the project URL and anon key from Supabase Project Settings > API. The LGU portal, administrative CRUD, and private profile-picture uploads also use `SUPABASE_SERVICE_ROLE_KEY`; keep it server-only.
6. Start the app:

```bash
npm run dev
```

Open http://localhost:3000.

## Automatic SMS vaccination reminders

The Vercel cron job at `/api/cron/vaccination-alerts` runs daily and sends SMS reminders for vaccinated animals due in 7 days, due tomorrow, and overdue. Users manage their language and SMS preferences from **Profile and security**; the LGU account can also manage them from **User accounts**. English is the default language. Failed or stale in-progress deliveries are retried on later runs, and scheduled deliveries are queued before sending so unfinished work can resume.

Run the current `supabase/schema.sql` before deploying, whether setting up a new project or updating an existing one. It includes SMS account verification, LGU/Staff permissions, the profile-picture column and private storage bucket, and is designed to be rerun. Back up an existing project first: most records are retained, but the script converts legacy roles to Staff, drops the obsolete `profiles.notify_email` column, removes retired veterinarian invites and non-SMS OTPs, and deletes old placeholder puroks only when no animal references them. Staff can read appointments assigned to them, feedback, user lists, and lookup data but cannot manage those records; the LGU Portal handles appointment, user/invitation, feedback, purok, and vaccine CRUD. Each attempted SMS records its recipient, message, attempt count, status, and provider error/message ID in `vaccination_alerts`; keep database access restricted. Pet photos are stored in the private `animal-images` bucket. Client and Staff profile pictures use a separate private `profile-images` bucket; the LGU picture is stored there too.

## Reports

The staff Reports workspace separates animal registry, vaccination, map coverage, and stray/pound reports. Use **All reports** to review them together. In **Reports to export**, choose any combination of report types (or select all), then choose PDF, Word, or Excel-compatible format to export them together. PDF uses the browser print dialog; Word and Excel exports use `.doc` and `.xls` files.

Configure these server-side environment variables in Vercel:

```text
CRON_SECRET=long-random-secret
SEMAPHORE_API_KEY=your-semaphore-api-key
# Optional — must be a sender name registered with Semaphore.
SEMAPHORE_SENDER_NAME=your-registered-sender-name
# Optional — defaults to SMS; use "none" to pause automatic sends.
REMINDER_CHANNELS=sms
# Optional localization for the barangay and clinic name in reminder messages.
BARANGAY_NAME=Barangay Estefania
CLINIC_INFO=the barangay health station
```

Set the optional sender name only if it is registered with Semaphore; otherwise, Semaphore uses the account default. `SMS_API_URL` may override the Semaphore endpoint and must use HTTPS. Keep these values server-side and never use `NEXT_PUBLIC_*` variables for SMS credentials. The scheduled job runs at 16:00 UTC, which is midnight in the Philippines. The endpoint processes a bounded number of deliveries concurrently and reports SMS encoding and segment counts.

Test targeting and message generation without sending or writing delivery/notification records by calling `/api/cron/vaccination-alerts?dryRun=1` with the same `Authorization: Bearer <CRON_SECRET>` header used by the scheduled job. The response includes recipient previews, language, SMS encoding/segments, and an SMS summary; protect the cron secret because the preview includes contact information.

Staff can use **SMS messaging** in the workspace, and the LGU Portal at `/lgu` has the same feature. It sends a custom message to one active client or to active clients with vaccinated animals due in exactly 7 days. The recipient preview must be confirmed before sending. This manual message is separate from the scheduled reminder. The former LGU portal URL redirects to `/lgu`.

The LGU SMS page also has a **Test SMS** form for sending a sample message to a phone number you control. The message can be edited; confirm before sending. Audit logs are available only in the LGU Portal.

## Publish With Supabase and Vercel

### 1. Create the Supabase project

1. Create a project at [supabase.com](https://supabase.com).
2. In **SQL Editor**, run `supabase/schema.sql`.
3. In **Authentication > Users**, create the first user.
4. In **SQL Editor**, create the matching staff profile, replacing the values:

```sql
insert into public.profiles (id, full_name, role, username)
values ('<auth-user-uuid>', 'Maria Cruz', 'staff', 'maria.cruz');
```

5. In **Authentication > URL Configuration**, add the local URL and the final Vercel URL to the allowed redirect URLs:
	- `http://localhost:3000`
	- `https://your-project.vercel.app`

### 2. Publish the Next.js app

1. Put this folder in its own Git repository, or import it as the Vercel project root. The Vercel **Root Directory** must be `robotograhv2-vercel` if importing the parent workspace repository.
2. Import the repository at [vercel.com/new](https://vercel.com/new).
3. Keep the framework preset as **Next.js** and the build command as `npm run build`.
4. Add these Vercel environment variables for **Production**, **Preview**, and **Development**:

```text
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
ADMIN_USERNAME=your-lgu-username
ADMIN_PASSWORD=your-lgu-password
ADMIN_SESSION_SECRET=long-random-secret
```

5. Deploy. Open the Vercel URL and sign in with the Supabase Auth user created above.

For CLI publishing, from this directory run `npx vercel login`, then `npx vercel --prod`. Set the two environment variables in the Vercel project settings before deploying.

The dashboard starts in demo mode when Supabase variables are absent, so it can be shown immediately. When the variables are present and an authenticated user can read `animals`, it loads live records and derives the summary metrics from them. The registration form inserts into Supabase; without Supabase configured, a registration is kept in the browser session for demonstration.

For a live demo, create an Auth user, add a matching `profiles` row with the `staff` role, then sign in through the dashboard. Staff accounts have the combined animal-workspace permissions of the former Admin and BHW roles, but selected administrative CRUD (appointments, accounts and invitations, feedback status, puroks, and vaccines) belongs to the separate LGU Portal. The LGU Portal uses its own credentials and manages Staff approvals and system audit logs. Anonymous Supabase sessions are sent to the sign-in screen and cannot register records because of RLS.

## Security notes

- Never expose a Supabase service-role key in browser code or `NEXT_PUBLIC_*` variables.
- Keep Row Level Security enabled on every public table.
- Configure Supabase Auth redirect URLs for both localhost and the Vercel deployment URL.
