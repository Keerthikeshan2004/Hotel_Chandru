import json
import os
from decimal import Decimal
from pathlib import Path
from django.contrib.auth.hashers import make_password
from django.contrib.sessions.models import Session
from django.db import transaction
from .models import AppSetting, ComboPack, CustomerAccount, Dish, DishSection, Order, OtpVerification, Review

SEED_FILE = Path(__file__).resolve().parent / 'seed_data.json'
OWNER_MOBILE = '9876543210'
OWNER_NAME = 'ChandruAdmin'
OWNER_ADDRESS = 'Madurai Rd, Palayampatti, Tamil Nadu 626112'
OWNER_PINCODE = '626112'

_SEED_CACHE = None


def load_seed_data():
    global _SEED_CACHE
    if _SEED_CACHE is None:
        with open(SEED_FILE, 'r', encoding='utf-8') as f:
            _SEED_CACHE = json.load(f)
    return _SEED_CACHE


def get_serviceable_pincodes():
    return set(load_seed_data().get('serviceable_pincodes', ['626112']))


def get_addon_price_map():
    return {a['id']: a for a in load_seed_data().get('addons', [])}


def is_kitchen_open():
    row = AppSetting.objects.filter(key='kitchen_open').first()
    if row is None:
        return True
    return row.value != 'false'


def set_kitchen_open(value: bool):
    AppSetting.objects.update_or_create(
        key='kitchen_open',
        defaults={'value': 'true' if value else 'false'},
    )


def ensure_seeded():
    """Idempotently seed the owner account, manageable categories, 16 photographed dishes, and 3 combo packs."""
    try:
        data = load_seed_data()
        with transaction.atomic():
            owner = CustomerAccount.objects.filter(mobile=OWNER_MOBILE).first()
            env_pw = (os.environ.get('ADMIN_PASSWORD') or '').strip()
            if owner is None:
                CustomerAccount.objects.create(
                    name=OWNER_NAME,
                    mobile=OWNER_MOBILE,
                    address=OWNER_ADDRESS,
                    pincode=OWNER_PINCODE,
                    pin_hash=make_password(env_pw) if len(env_pw) >= 8 else '',
                    token_version=1,
                    role='owner',
                )
            else:
                update_fields = []
                if owner.name != OWNER_NAME:
                    owner.name = OWNER_NAME
                    update_fields.append('name')
                if env_pw and len(env_pw) >= 8:
                    owner.role = 'owner'
                    owner.pin_hash = make_password(env_pw)
                    update_fields.extend(['role', 'pin_hash'])
                if update_fields:
                    owner.save(update_fields=update_fields)

            # One-time security upgrade: remove old customer accounts, flush sessions, and reset owner old 4-digit PIN
            if not AppSetting.objects.filter(key='security_v2_customer_reset').exists():
                Review.objects.filter(customer__role='customer').delete()
                Order.objects.filter(customer__role='customer').delete()
                CustomerAccount.objects.filter(role='customer').delete()
                OtpVerification.objects.all().delete()
                Session.objects.all().delete()
                for ow in CustomerAccount.objects.filter(role='owner'):
                    if not (env_pw and len(env_pw) >= 8):
                        ow.pin_hash = ''
                    ow.token_version = (ow.token_version or 1) + 1
                    ow.save(update_fields=['pin_hash', 'token_version'])
                AppSetting.objects.update_or_create(
                    key='security_v2_customer_reset',
                    defaults={'value': '1'},
                )

            if not AppSetting.objects.filter(key='kitchen_open').exists():
                AppSetting.objects.create(key='kitchen_open', value='true')

            # Seed default manageable categories once
            if not AppSetting.objects.filter(key='sections_v1_seeded').exists():
                for idx, sec_name in enumerate(data.get('sections', [])):
                    DishSection.objects.get_or_create(
                        name=sec_name,
                        defaults={'sort_order': idx},
                    )
                AppSetting.objects.update_or_create(
                    key='sections_v1_seeded',
                    defaults={'value': '1'},
                )

            # One-time curated 16-dish migration where every dish has its own unique image
            if not AppSetting.objects.filter(key='menu_v3_curated_16').exists():
                Dish.objects.all().delete()
                Dish.objects.bulk_create([
                    Dish(
                        name=d['name'],
                        category=d['category'],
                        menu_section=d.get('menu_section') or 'Starters',
                        price=Decimal(str(d['price'])),
                        description=d['description'],
                        image_url=d.get('image_url') or '',
                        visual_motif=d.get('visual_motif') or 'dosa',
                        is_available=bool(d.get('is_available', 1)),
                        is_special=bool(d.get('is_special', 0)),
                    )
                    for d in data.get('dishes', [])
                ])
                # Ensure all dish sections exist in DishSection
                for idx, sec_name in enumerate(data.get('sections', [])):
                    DishSection.objects.get_or_create(
                        name=sec_name,
                        defaults={'sort_order': idx},
                    )
                AppSetting.objects.update_or_create(
                    key='menu_v3_curated_16',
                    defaults={'value': '1'},
                )

                # Refresh combos cleanly against the 16 curated dishes
                ComboPack.objects.all().delete()
                dish_by_name = {d.name: d for d in Dish.objects.all()}
                for c in data.get('combos', []):
                    items = []
                    for it in c.get('items', []):
                        target = dish_by_name.get(it.get('dish_name'))
                        if target:
                            items.append({'dishId': target.id, 'quantity': int(it.get('quantity', 1))})
                    if not items:
                        continue
                    cover = dish_by_name.get(c.get('cover_dish_name') or '')
                    ComboPack.objects.create(
                        title=c['title'],
                        description=c['description'],
                        cover_dish=cover,
                        discount_amount=Decimal(str(c.get('discount_amount', 0))),
                        items_json=json.dumps(items),
                        is_available=bool(c.get('is_available', True)),
                    )
                AppSetting.objects.update_or_create(
                    key='combos_v3_curated',
                    defaults={'value': '1'},
                )
    except Exception:
        # Ignore before migrations are applied (e.g. during initial manage.py migrate)
        pass
