# DC acknowledgement rollout

1. Apply `20261215_create_challan_acknowledgements.sql` to the same MySQL database used by the RFID backend before deploying this feature.
2. The migration creates one secure QR token per existing delivery challan and future DC creation creates its token in the DC transaction.
3. Configure the backend environment variable `FRONTEND_URL` to the public base URL of the RFID frontend (for example, `https://rfid-frontend-bice.vercel.app`). For local testing, set it to `http://localhost:5173`.
4. Install backend dependencies with `npm install` so the new `qrcode` dependency is installed.
5. Deploy/restart the backend and frontend UAT branches.

Acknowledgement confirmation is restricted by the backend to existing role IDs 1 and 2 (the Admin/Super Admin roles already used by the frontend role routes). The QR token is an unguessable reference, not a login credential. The user must still authenticate with the existing RFID login.
