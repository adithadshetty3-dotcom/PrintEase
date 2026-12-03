# PrintEase: deploy (Vercel + Supabase) and run locally

## 1. Environment variables (Vercel -> Project -> Settings -> Environment Variables)
| Name | What |
|---|---|
| `POSTGRES_URL` or `DATABASE_URL` | Supabase connection string. The Supabase integration usually adds `POSTGRES_URL` already; if not, paste the "Transaction pooler" string from Supabase -> Connect. |
| `SHOP_PIN` | PIN the shopkeeper types on /shop.html |
| `ENCRYPTION_KEY` | long random secret (16+ chars). Generate: `python -c "import secrets; print(secrets.token_urlsafe(32))"`. **Keep a copy somewhere safe: if it is lost or changed, stored orders and files cannot be decrypted.** |

## 2. Deploy
Extract the zip over the project folder, then `git add . && git commit -m "validation, encryption, delete" && git push`.
Vercel redeploys. Check `https://YOUR-SITE.vercel.app/api/health` -> `{"ok":true}`.
Tables are created on the first request. If you created `pe_` tables with an earlier version, drop them first
(Supabase -> SQL editor: `DROP TABLE IF EXISTS pe_file_chunks, pe_order_files, pe_orders, pe_settings CASCADE;`).

## 3. Run on your computer (localhost)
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
