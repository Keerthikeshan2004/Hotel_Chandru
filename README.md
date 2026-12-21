# Food Hotel Chandru — Pure HTML / CSS / JS + Python / Django + SQLite3

This `django_project/` folder is a **100% standalone Python + Django + SQLite3 + HTML/CSS/JS** version of **Food Hotel Chandru** (`Madurai Rd, Palayampatti, Tamil Nadu 626112`, Phone: `096981 25969`). It requires **zero Node.js and zero TypeScript**.

## Run Locally (Windows / VS Code)
```cmd
cd django_project
py -m pip install -r requirements.txt
py manage.py migrate
py manage.py runserver
```
Open: `http://127.0.0.1:8000`

*(If you already created a Python virtual environment, activate it first, then run `py manage.py migrate` and `py manage.py runserver`.)*

## What Is Automatically Created in `db.sqlite3`
On the first page load, `orders/seed.py` automatically seeds:
- All **71 original Hotel Chandru menu dishes** across 12 sections
- All **3 default combo packs**
- **3 Today's Specials** (`Mutton Chukka`, `Mutton Kothu Parotta`, `Chicken Biryani`)
- Kitchen Open/Closed toggle setting

## Optional Environment Variables
- `ADMIN_PIN`: Optional 4-digit owner PIN override (when blank, the owner sets a PIN on first login).
- `DJANGO_SECRET_KEY`: Set a strong random secret key when deploying online.
- `DJANGO_DEBUG`: Set to `False` in production.
- `ALLOWED_HOSTS`: Comma-separated domain names in production (e.g. `example.com`).
- `CHANDRU_DATA_DIR`: Optional persistent disk directory for `db.sqlite3` and uploaded dish photos (`uploads/`).
