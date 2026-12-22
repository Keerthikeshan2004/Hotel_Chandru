# Food Hotel Chandru — Pure HTML / CSS / JS + Python / Django + SQLite3

This `django_project/` folder is a **100% standalone Python + Django + SQLite3 + HTML/CSS/JS** version of **Food Hotel Chandru** (`Madurai Rd, Palayampatti, Tamil Nadu 626112`, Phone: `096981 25969`). It requires **zero Node.js and zero TypeScript**.

## Run Locally (Windows / VS Code)
```cmd
cd django_project
copy .env.example .env
py -m pip install -r requirements.txt
py manage.py migrate
py manage.py runserver
```
Open: `http://127.0.0.1:8000`

*(On macOS/Linux, use `cp .env.example .env`, `python3 -m pip install -r requirements.txt`, `python3 manage.py migrate`, and `python3 manage.py runserver`. If you use a virtual environment, activate it first.)*

## Configure Brevo Email OTP (for Customer Sign-Up)
Open your local `django_project/.env` file (never commit `.env` to GitHub) and set:
- `BREVO_API_KEY` — Your Brevo **REST API key** (starts with `xkeysib-`, found under **Brevo → SMTP & API → API Keys**). Do **not** put an `xsmtpsib-` SMTP key in `BREVO_API_KEY`.
- `BREVO_SENDER_EMAIL` — Your verified sender email from **Brevo → Senders & IP**.
- `BREVO_SENDER_NAME` — `"Food Hotel Chandru"`
- Optional SMTP fallback (for local testing if needed): `BREVO_SMTP_HOST`, `BREVO_SMTP_PORT`, `BREVO_SMTP_LOGIN`, `BREVO_SMTP_KEY`.

Django automatically loads `django_project/.env` on startup without overwriting real server environment variables (such as Render Environment Variables).

## What Is Included & Automatically Seeded in `db.sqlite3`
On the first page load, `orders/seed.py` automatically seeds:
- **16 photographed Hotel Chandru dishes** across editable categories (Starters, Chapathi Variety, Parotta Variety, Biryani Specials, Meals, Tiffin, Drinks & Snacks — all dish and hero images live inside `orders/static/orders/images/`)
- **3 default combo packs** and **3 Today's Specials**
- **Kitchen Open/Closed** toggle setting
- **Admin console (`ChandruAdmin`)** with Orders queue, Menu CRUD, Category add/remove CRUD, Combo Builder, Customers list, and Sales Overview Graph (1 / 3 / 7 days)
- **Customer security:** Strong password policy (8+ chars, uppercase, lowercase, number, symbol) + 2-step Brevo Email OTP verification (5-minute expiry, attempt limits, resend cooldown, rate limiting)

## Optional Environment Variables
- `ADMIN_PASSWORD`: Optional strong owner password override for `ChandruAdmin` login (when blank, the owner sets a strong password on first login).
- `DJANGO_SECRET_KEY`: Set a strong random secret key when deploying online.
- `DJANGO_DEBUG`: Set to `False` in production.
- `ALLOWED_HOSTS`: Comma-separated domain names in production (e.g. `hotel-chandru.onrender.com`).
- `CHANDRU_DATA_DIR`: Optional persistent disk directory for `db.sqlite3` and uploaded dish photos (`uploads/`).
