import json
import os
from decimal import Decimal
from pathlib import Path
from django.contrib.auth.hashers import make_password
from django.db import transaction
from .models import AppSetting, ComboPack, CustomerAccount, Dish

SEED_FILE = Path(__file__).resolve().parent / 'seed_data.json'
OWNER_MOBILE = '9876543210'
OWNER_NAME = 'Keerthikeshan'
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
    """Idempotently seed the owner account, 71 original dishes, and 3 combo packs."""
    try:
        data = load_seed_data()
        with transaction.atomic():
            # Owner account (PIN read from ADMIN_PIN env var, or claimed on first login)
            owner = CustomerAccount.objects.filter(mobile=OWNER_MOBILE).first()
            env_pin = (os.environ.get('ADMIN_PIN') or '').strip()
            if owner is None:
                CustomerAccount.objects.create(
                    name=OWNER_NAME,
                    mobile=OWNER_MOBILE,
                    address=OWNER_ADDRESS,
                    pincode=OWNER_PINCODE,
                    pin_hash=make_password(env_pin) if (len(env_pin) == 4 and env_pin.isdigit()) else '',
                    role='owner',
                )
            elif env_pin and len(env_pin) == 4 and env_pin.isdigit():
                owner.role = 'owner'
                owner.pin_hash = make_password(env_pin)
                owner.save(update_fields=['role', 'pin_hash'])

            if not AppSetting.objects.filter(key='kitchen_open').exists():
                AppSetting.objects.create(key='kitchen_open', value='true')

            # Seed exact 71-dish menu once
            if not AppSetting.objects.filter(key='menu_v2_original').exists():
                if Dish.objects.count() > 0:
                    # Replace old pre-v2 starter dishes if upgrading cleanly
                    old_names = set(Dish.objects.values_list('name', flat=True))
                    new_names = {d['name'] for d in data.get('dishes', [])}
                    if not (new_names & old_names) or len(old_names) < 30:
                        Dish.objects.all().delete()
                if Dish.objects.count() == 0:
                    Dish.objects.bulk_create([
                        Dish(
                            name=d['name'],
                            category=d['category'],
                            menu_section=d.get('menu_section') or 'House Specials',
                            price=Decimal(str(d['price'])),
                            description=d['description'],
                            image_url=d.get('image_url') or '',
                            visual_motif=d.get('visual_motif') or 'dosa',
                            is_available=bool(d.get('is_available', 1)),
                            is_special=bool(d.get('is_special', 0)),
                        )
                        for d in data.get('dishes', [])
                    ])
                AppSetting.objects.update_or_create(
                    key='menu_v2_original',
                    defaults={'value': '1'},
                )

            # Seed 3 default combo packs once
            if not AppSetting.objects.filter(key='combos_v1_seeded').exists():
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
                    key='combos_v1_seeded',
                    defaults={'value': '1'},
                )
    except Exception:
        # Ignore before migrations are applied (e.g. during initial manage.py migrate)
        pass
