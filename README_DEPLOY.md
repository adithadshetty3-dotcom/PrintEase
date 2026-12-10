# PrintEase: deploy (Vercel + Supabase) and run locally

## Project structure
```
PrintEase/
├── api/              backend (FastAPI)
├── public/           everything the browser opens (Vercel serves this folder)
│   ├── index.html  shop.html  request.html
│   ├── css/          style.css  shop.css  request.css
│   └── js/           script.js  shop.js  request.js  theme.js
├── run_local.py      run the whole app on localhost
├── vercel.json       Vercel settings
├── requirements.txt
├── .env.example      copy to .env and fill in
└── README_DEPLOY.md
```

## 1. Environment variables (Vercel -> Project -> Settings -> Environment Variables)
| Name | What |
|---|---|
| `POSTGRES_URL` or `DATABASE_URL` | Supabase connection string. The Supabase integration usually adds `POSTGRES_URL` already; if not, paste the "Transaction pooler" string from Supabase -> Connect. |
| `SHOP_PIN` | PIN the shopkeeper types on /shop.html |
| `ENCRYPTION_KEY` | long random secret (16+ chars). Generate: `python -c "import secrets; print(secrets.token_urlsafe(32))"`. **Keep a copy somewhere safe: if it is lost or changed, stored orders and files cannot be decrypted.** |

## 2. Why "fra1" is in vercel.json
Your Supabase project is in Frankfurt (eu-central-1). `"regions": ["fra1"]` runs the backend in Frankfurt too, next to the
database, which makes every screen much faster (a backend on another continent pays about 100 ms per database query).
If your Supabase region ever changes, change this value as well.

## 3. Deploy
Extract the zip over the project folder, then `git add . && git commit -m "validation, encryption, delete" && git push`.
Vercel redeploys. Check `https://YOUR-SITE.vercel.app/api/health` -> `{"ok":true}`.
Tables are created and upgraded automatically on the first request, so you do not need to drop anything.

## 4. Run on your computer (localhost)
```
pip install -r requirements.txt uvicorn
copy .env.example .env      (macOS/Linux: cp)   then fill in the three values
python run_local.py
```
Open http://localhost:8000 (student) and http://localhost:8000/shop.html (shopkeeper).
`.env` is in `.gitignore`, so it is never pushed to GitHub.

## What the backend does
- Validates everything on the server (name, file type and real file content, sizes, copies, paper/sides/layout) as well as in the browser.
- Encrypts names, file names and file contents (AES-256-GCM) before they go into the database.
- HTTP methods: GET (list/read), POST (create order), PUT (upload pieces, shop open/pause), PATCH (order status), DELETE (remove an order).

## Order life cycle
Waiting -> Printing (automatic, first come first served) -> **Mark as Ready** -> **Picked Up**.
Picked Up moves the order to "Recently picked up" for 30 minutes, where **Undo** brings it back. The order and its files are
kept for **24 hours** after pick-up so the student can use the **complaint box**; after that the order, the student's name and the
files are deleted from the database (the DELETE method). Only anonymous totals (amount, sheets, time) are kept for the Analytics page.
Students follow their order in **Track order**; the page shows their place in the queue and turns green when it is ready.

## Complaint box
After pick-up, the student's Track order page shows "Any issue with this order?" (free text up to 2000 characters, plus up to 3 photos of the
problem; text or a photo is enough; sent to `POST /api/track/{token}/complaint`). The order comes back into the shopkeeper's queue with the status **Complaint** and the
student's message under it, with a **Photo 1/2/3** button for each photo. The shopkeeper fixes it and presses **Resolve & Ready again**; the order is then Ready, and **Picked Up**
finishes it again. The student sees Complaint sent -> Being fixed -> Ready to collect again on Track order.
The message and photos are encrypted like the other data. Photos are shrunk in the browser (max 1600 px, JPEG) before upload and can only be
opened with the shop PIN (`GET /api/orders/{token}/complaint-images/{n}`). The public tracking page never returns the message or photos.
Photos are deleted with the order after 24 hours. The database gets the new columns and a `pe_complaint_images` table automatically on the first request.
