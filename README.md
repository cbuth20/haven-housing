# Haven Housing Solutions

A comprehensive property management platform for insurance, corporate, and government relocation services.

## 🏗️ Tech Stack

- **Frontend**: Next.js 16 (App Router), React 19, TypeScript
- **Styling**: Tailwind CSS 4 with custom brand theme
- **Backend**: Netlify Functions (serverless)
- **Database**: Supabase (PostgreSQL with Row Level Security)
- **Authentication**: Supabase Auth
- **File Storage**: Supabase Storage
- **State Management**: Zustand
- **Forms**: React Hook Form + Zod validation
- **Maps**: Google Maps SDK
- **Hosting**: Netlify

## 🚀 Quick Start

### Prerequisites

- Node.js 24
- npm or yarn
- Supabase account
- Google Maps API key (for property search)
- Netlify account (for deployment)

### Installation

1. **Clone the repository**
   ```bash
   git clone https://github.com/cbuth20/haven-housing.git
   cd haven-housing
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Set up environment variables**

   Copy `.env.example` to `.env.local`:
   ```bash
   cp .env.example .env.local
   ```

   Fill in your environment variables:
   ```env
   # Supabase (Client-side)
   NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key

   # Supabase (Server-side - Netlify Functions)
   SUPABASE_URL=https://your-project.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

   # Google Maps
   NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=your-google-maps-api-key

   # Walk Score
   NEXT_PUBLIC_WALKSCORE_API_KEY=your-walkscore-api-key

   ```

   `.env.example` also lists the optional ones: Turnstile, Salesforce (one
   login for leads, a separate one for the partner portal) and Postmark.

4. **Set up Supabase**

   For local work, start Docker Desktop and run the local stack:
   ```bash
   supabase start      # first run applies every migration and the seed data
   supabase db reset   # start again from a clean database
   ```

   Point `.env.local` at the URL and keys it prints. Sample sign-ins are at
   the top of `supabase/seed.sql`.

   Don't run `supabase db push`, `supabase config push` or `supabase link`
   for local work: the hosted project is production.

   For a new hosted project, apply everything in `supabase/migrations/` in
   order and create a storage bucket for property photos:

   - Go to Supabase Dashboard → Storage
   - Create a new bucket named `property-photos`
   - Set it to public

5. **Run development server**
   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000)

   This serves pages only; calls to `/.netlify/functions/*` return 404.

6. **Run the site with Netlify Functions**
   ```bash
   netlify dev --offline --port 8888 --target-port 3000 --command "npx next dev -p 3000"
   ```

   Open [http://localhost:8888](http://localhost:8888). Keep `--offline`: it
   stops the CLI from loading the production environment variables.

## 📁 Project Structure

```
haven-housing/
├── app/                          # Next.js App Router
│   ├── layout.tsx                # Root layout
│   ├── page.tsx                  # Homepage
│   ├── login/                    # Authentication pages
│   ├── register/
│   ├── properties/               # Property search & detail
│   ├── services/                 # Service pages with forms
│   ├── contact/                  # Contact page
│   ├── submit-property/          # Public property submission
│   ├── portal/                   # Partner referral portal
│   ├── setup/, join/             # Partner invitation links
│   └── admin/                    # Admin dashboard
├── components/                   # React components
│   ├── common/                   # Reusable UI components
│   ├── layout/                   # Layout components
│   ├── forms/                    # Form components
│   └── property/                 # Property-related components
├── lib/                          # Utilities
│   ├── supabase.ts               # Supabase client
│   ├── api.ts                    # API client
│   └── utils.ts                  # Helper functions
├── hooks/                        # Custom React hooks
├── store/                        # Zustand state management
├── types/                        # TypeScript types
├── netlify/functions/            # Serverless functions
│   └── utils/                    # Shared utilities
├── supabase/migrations/          # Database migrations
└── public/                       # Static assets
```

## 🔐 Authentication & Authorization

### User Roles

- **Admin**: Full access to all features including property management, user management, and submission review
- **Client**: Can view properties and submit inquiries (default role)

Partner companies have their own roles, kept in `partner_members`:

- **Company admin**: Sees all of the company's referrals and its referral fees, invites people, and can make a member an admin
- **Member**: Submits referrals and sees only their own; never sees referral fees

Only Haven staff can change a company admin back to a member or remove them.

### Creating Your First Admin User

1. Register a user account through the UI at `/register`
2. Go to your Supabase Dashboard → Table Editor → `user_profiles`
3. Find your user and update the `role` column from `client` to `admin`:
   ```sql
   UPDATE user_profiles
   SET role = 'admin'
   WHERE email = 'your-email@example.com';
   ```
4. Sign out and sign back in to see admin features

### Security Model

The application uses a multi-layer security approach:

1. **Database Layer**: Row Level Security (RLS) policies in Supabase
2. **API Layer**: Auth middleware in Netlify Functions
3. **Frontend Layer**: Route guards and conditional rendering

## 🗄️ Database Schema

### Core Tables

- **user_profiles**: User accounts with roles
- **properties**: Property listings with full details
- **property_submissions**: Public property submissions awaiting review
- **form_submissions**: All form submissions (insurance, corporate, government, contact)
- **points_of_contact**: Property contact persons
- **property_pocs**: Many-to-many junction table
- **partner_companies**, **partner_members**: Partner companies and who belongs to them
- **partner_invites**, **partner_setup_links**: Hashed 7-day invitation links, for existing accounts and new people
- **referrals**: Partner referrals, sent to Salesforce and kept in step with it
- **referral_fee_lines**, **referral_fee_payments**, **partner_fee_programs**: Copies of fee data from Salesforce

### Key Features

- **Geolocation Search**: Built-in `search_properties()` function for radius-based search
- **Automatic Timestamps**: `updated_at` triggers on all tables
- **Salesforce Integration**: Fields for tracking sync status
- **Flexible Storage**: JSONB columns for extensible form data

## 🚀 Deployment

### Netlify Deployment

1. **Connect repository to Netlify**
   - Go to Netlify Dashboard
   - Click "Add new site" → "Import an existing project"
   - Connect your GitHub repository

2. **Configure environment variables**
   - In Netlify Dashboard → Site settings → Environment variables
   - Add all variables from `.env.local`

3. **Build settings** (should auto-detect from netlify.toml):
   - Build command: `npm run build`
   - Publish directory: `.next`
   - Functions directory: `netlify/functions`

4. **Deploy**
   - Push to main branch
   - Netlify will automatically build and deploy

### Custom Domain

1. Go to Netlify Dashboard → Domain settings
2. Add your custom domain
3. Configure DNS records as instructed

## 📝 API Documentation

### Properties API

**Create Property** (Admin only)
```
POST /.netlify/functions/properties-create
Authorization: Bearer <token>
Content-Type: application/json

{
  "title": "Beautiful 2BR Apartment",
  "street_address": "123 Main St",
  "city": "Austin",
  "state": "TX",
  "zip_code": "78701",
  "beds": 2,
  "baths": 2,
  "monthly_rent": 2500,
  "status": "published"
}
```

**Update Property** (Admin only)
```
POST /.netlify/functions/properties-update
Authorization: Bearer <token>
Content-Type: application/json

{
  "id": "property-uuid",
  "title": "Updated Title",
  "monthly_rent": 2600
}
```

**Delete Property** (Admin only)
```
POST /.netlify/functions/properties-delete
Authorization: Bearer <token>
Content-Type: application/json

{
  "id": "property-uuid"
}
```

**Search Properties** (Public)
```
POST /.netlify/functions/properties-search
Content-Type: application/json

{
  "lat": 30.2672,
  "lon": -97.7431,
  "radius": 20,
  "minBeds": 2,
  "minBaths": 2,
  "allowsPets": true,
  "maxRent": 3000
}
```

### Form Submission APIs

All form submission endpoints are public (no authentication required):

- `POST /.netlify/functions/form-submit-insurance`
- `POST /.netlify/functions/form-submit-corporate`
- `POST /.netlify/functions/form-submit-government`
- `POST /.netlify/functions/form-submit-contact`

## 🎨 Branding

### Colors

- **Navy**: `#063665` (Primary)
- **Orange**: `#F58A07` (Secondary/CTA)
- **Yellow**: `#FFCE00` (Accent)

### Typography

- **Headings**: Walter (serif)
- **Body**: Termina (sans-serif)

### Tailwind Classes

```jsx
<h1 className="text-navy font-heading">Heading</h1>
<button className="bg-orange text-white">Button</button>
<div className="bg-yellow-50">Highlighted section</div>
```

## 🧪 Development

### Running Tests

```bash
npm test                   # unit tests
npm run test:integration   # needs the local Supabase stack running
npm run test:e2e           # browser tests; also needs the local stack
```

The browser tests start their own `netlify dev` on port 8888, so stop yours
first. GitHub Actions runs all of these, plus lint, types and the build
(`.github/workflows/ci.yml`).

### Linting

```bash
npm run lint
```

### Build for Production

```bash
npm run build
npm start
```

## 🔌 Integrations

### Google Maps Setup

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project or select existing
3. Enable these APIs:
   - Maps JavaScript API
   - Geocoding API
   - Places API (New)
4. Create API credentials
5. Add your domain to API restrictions
6. Copy API key to `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`

### Salesforce

Two separate logins, both using the client credentials flow:

- **Leads** (`SALESFORCE_*`): website form submissions.
- **Partner portal** (`SALESFORCE_PORTAL_*`): sends referrals, links members to Contacts, and reads back statuses and referral fees. It syncs hourly (`partner-sync-scheduled`) and from the "Sync with Salesforce" button on the admin Partners page.

Salesforce is where fee types, amounts, statuses and payments are changed; the portal only reads them.

Before the portal goes live, follow the [launch checklist](docs/partner-portal-launch-checklist.md).

## 📋 Features Checklist

### Implemented

- ✅ Next.js project setup with TypeScript and Tailwind
- ✅ Supabase database schema with RLS policies
- ✅ User authentication (sign up, sign in, sign out)
- ✅ Role-based access control (admin/client)
- ✅ Netlify Functions setup
- ✅ Property CRUD APIs
- ✅ Form submission handlers
- ✅ Salesforce lead integration
- ✅ Professional homepage and navigation
- ✅ Responsive layout with header/footer
- ✅ Property search with Google Maps, and property detail pages
- ✅ Service pages with forms
- ✅ Property submission and review
- ✅ Admin dashboard, property and user management
- ✅ Photo upload, bulk import (CSV/Excel with photos) and export
- ✅ Partner referral portal (on the `partner-portal` branch, not yet live)

### To Be Implemented

- ⏳ Reason shown on voided referral fees (needs a Salesforce field)

## 🐛 Troubleshooting

### Build Errors

**Issue**: `tailwindcss` PostCSS error
```bash
npm install -D @tailwindcss/postcss
```

**Issue**: Module format errors
- Remove `"type": "commonjs"` from package.json

### Runtime Errors

**Issue**: Supabase connection fails
- Check that environment variables are set correctly
- Verify Supabase project is active
- Check RLS policies are applied

**Issue**: 401 Unauthorized on API calls
- Ensure you're signed in
- Check that auth token is being sent in Authorization header
- Verify user has correct role for the operation

## 📞 Support

For questions or issues:
- Email: dev@havenhousing.com
- GitHub Issues: https://github.com/cbuth20/haven-housing/issues

## 📄 License

Copyright © 2026 Haven Housing Solutions. All rights reserved.
