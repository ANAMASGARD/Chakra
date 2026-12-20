# Chakra web

[Local setup and checks](../README.md#run-locally) · [Architecture](https://chakra.superacharya.com/architecture) · [Developer log](../DEVLOG.md)

Copy [.env.example](.env.example) to `.env.local` and fill in the Clerk development keys. From this directory run `npm ci` and `npm run dev`. Open [Chakra](http://localhost:3000) or [the system design](http://localhost:3000/architecture).

Next.js forwards `/api/v1/*` to FastAPI. Set `CHAKRA_API_URL` before building if the API runs elsewhere. Run `npm run lint && npm test && npm run build` to verify the frontend.
