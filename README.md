# QueueLess
A MERN virtual queue management application for walk-in services. Organizations create service queues and share a public link or QR code; customers join without an account and track their turn.

## Features
- Organization registration, sign-in and scoped dashboard
- Service creation and open/close joining
- Public queue links and QR codes
- Sequential tokens, FIFO staff actions, complete/skip/cancel
- Customer position and estimated wait, with five-second polling
- Public display mode

## Architecture
React + Vite frontend, Express API, MongoDB Atlas via Mongoose. The production Express process serves the compiled frontend and API on the same origin. JWT bearer tokens are held in sessionStorage; customer credentials are held locally in the browser and only their hash is stored in MongoDB. Atomic counter allocation and token insertion use MongoDB transactions. A partial unique index prevents more than one serving token per service. Staff actions are organization-scoped and completion targets the displayed entry ID. Customer join retries reuse the same browser-generated credential.

## Run locally
Requires Node.js 22+ and a MongoDB Atlas replica-set cluster.
1. Copy backend/.env.example to backend/.env. Set MONGODB_URI and a strong random JWT_SECRET (32+ characters). Never commit .env.
2. In backend, run `npm install` then `npm run dev`.
3. In frontend, run `npm install` then `npm run dev`.
4. Open http://localhost:5173. Vite proxies /api to port 5000.

## Deploy
Use Render's free Web Service or Blueprint with the repository root as the root directory.
- Build: `npm install --prefix frontend && npm run build --prefix frontend && npm install --prefix backend`
- Start: `npm start --prefix backend`
- Health check: `/api/v1/health`
- Environment variables: MONGODB_URI (set securely in Render), JWT_SECRET (random), NODE_ENV=production, NODE_VERSION=22
- Allow the service's outbound IP ranges in Atlas. Use the Render URL for both frontend and backend; a separate Vercel deployment is not needed. Do not configure VITE_API_URL for this same-origin deployment.
- Free-tier hosting may sleep when idle.

## Verification checklist
Register two organizations and verify isolation. Create a service, join from two browsers, verify token ordering and queue position, call next, complete or skip, cancel a waiting token, close joining, retry a join, and verify QR and public display on mobile. Attempt duplicate staff actions and ensure only the intended token is affected.

## Status and limitations
Source implementation is committed; a successful production deployment and live Atlas-backed end-to-end tests have not been verified. One counter per service, no SMS notifications or separate staff roles. Estimates are approximate. Browser-held credentials are lost if storage is cleared. Additional automated integration tests and production hardening are recommended.

## AI-assisted development
The initial architecture was reviewed using Code0 with GitHub Copilot CLI, according to the project owner's supplied review. The application implementation and subsequent revisions were AI-assisted in ChatGPT. No additional Code0 sessions or test results are claimed.
