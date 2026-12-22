import base64
import html
import hmac
import json
import os
import re
import secrets
import smtplib
import time
import urllib.error
import urllib.request
from datetime import timedelta
from decimal import Decimal, InvalidOperation
from email.message import EmailMessage
from pathlib import Path
from urllib.parse import urlparse

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.db.models import Avg, Count, Sum
from django.http import JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_http_methods

from .models import (
    ComboPack,
    CustomerAccount,
    Dish,
    DishSection,
    Order,
    OrderItem,
    OtpVerification,
    Review,
)
from .seed import (
    ensure_seeded,
    get_addon_price_map,
    get_serviceable_pincodes,
    is_kitchen_open,
    set_kitchen_open,
)

VALID_CATEGORIES = {'veg', 'non-veg', 'snacks'}
VALID_STATUSES = {'Pending', 'Preparing', 'Ready', 'Delivered', 'Cancelled'}
VALID_PAYMENT_METHODS = {'cod', 'counter', 'upi'}
VALID_PAYMENT_STATUSES = {'Unpaid', 'Paid'}
VALID_SPICE_LEVELS = {'Mild', 'Medium', 'Madurai Spicy'}
ORDER_MODIFY_WINDOW = timedelta(minutes=2)
MAX_IMAGE_UPLOAD_BYTES = 4 * 1024 * 1024
ALLOWED_UPLOAD_MIMES = {'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'}
UPLOADED_IMAGE_PATH_RE = re.compile(r'^/uploads/[a-f0-9]{32}\.(jpg|png|webp|gif)$')
DATA_URL_RE = re.compile(r'^data:(image/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$', re.I)


def _json_body(request):
    if not request.body:
        return {}
    try:
        data = json.loads(request.body.decode('utf-8'))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _normalize_mobile(raw):
    if not isinstance(raw, str):
        return ''
    digits = re.sub(r'\D', '', raw)
    if len(digits) == 12 and digits.startswith('91'):
        digits = digits[2:]
    return digits


_RATE_BUCKETS = {}


def _is_rate_limited(key: str, max_attempts: int, window_seconds: int) -> bool:
    now = time.time()
    hits = [ts for ts in _RATE_BUCKETS.get(key, []) if now - ts < window_seconds]
    if len(hits) >= max_attempts:
        _RATE_BUCKETS[key] = hits
        return True
    hits.append(now)
    _RATE_BUCKETS[key] = hits
    return False


def _validate_strong_password(password: str):
    if len(password) < 8:
        return 'Password must be at least 8 characters long.'
    if len(password) > 128:
        return 'Password must be 128 characters or fewer.'
    if not re.search(r'[A-Z]', password):
        return 'Password must include at least one uppercase letter (A–Z).'
    if not re.search(r'[a-z]', password):
        return 'Password must include at least one lowercase letter (a–z).'
    if not re.search(r'\d', password):
        return 'Password must include at least one number (0–9).'
    if not re.search(r'[^A-Za-z0-9\s]', password):
        return 'Password must include at least one special character (e.g., @, #, $, !).'
    return None


def _get_current_user(request):
    user_id = request.session.get('chandru_user_id')
    if not user_id:
        return None
    user = CustomerAccount.objects.filter(id=user_id).first()
    if not user:
        return None
    sess_tv = request.session.get('chandru_token_version')
    if sess_tv is not None and int(sess_tv) != int(user.token_version or 1):
        request.session.flush()
        return None
    return user


EMAIL_RE = re.compile(r'^[^\s@]+@[^\s@]+\.[^\s@]{2,}$')
OTP_TTL = timedelta(minutes=5)


def _normalize_email(raw) -> str:
    return raw.strip().lower() if isinstance(raw, str) else ''


def _has_brevo_config() -> bool:
    sender = (os.environ.get('BREVO_SENDER_EMAIL') or os.environ.get('SENDER_EMAIL') or '').strip()
    api_key = (os.environ.get('BREVO_API_KEY') or '').strip()
    smtp_login = (os.environ.get('BREVO_SMTP_LOGIN') or os.environ.get('SMTP_LOGIN') or '').strip()
    smtp_key = (os.environ.get('BREVO_SMTP_KEY') or os.environ.get('SMTP_KEY') or '').strip()
    return bool(sender and (api_key or (smtp_login and smtp_key)))


def _send_brevo_email_otp(to_email: str, to_name: str, code: str):
    sender_email = (os.environ.get('BREVO_SENDER_EMAIL') or os.environ.get('SENDER_EMAIL') or '').strip()
    sender_name = (os.environ.get('BREVO_SENDER_NAME') or 'Food Hotel Chandru').strip()
    api_key = (os.environ.get('BREVO_API_KEY') or '').strip()
    smtp_host = (os.environ.get('BREVO_SMTP_HOST') or 'smtp-relay.brevo.com').strip()
    smtp_port = int(os.environ.get('BREVO_SMTP_PORT') or 587)
    smtp_login = (os.environ.get('BREVO_SMTP_LOGIN') or os.environ.get('SMTP_LOGIN') or '').strip()
    smtp_key = (os.environ.get('BREVO_SMTP_KEY') or os.environ.get('SMTP_KEY') or '').strip()

    if not sender_email:
        return False, 'Email sender address is not configured on the server.'

    subject = f'{code} is your Food Hotel Chandru verification code'
    text_content = (
        f'Hello {to_name},\n\n'
        f'Your Food Hotel Chandru signup verification OTP is: {code}\n\n'
        f'This code expires in 5 minutes. Do not share this code with anyone.\n\n'
        f'— Food Hotel Chandru, Madurai Rd, Palayampatti'
    )
    safe_name = html.escape(to_name)
    safe_code = html.escape(code)
    html_content = (
        '<div style="font-family:Arial,sans-serif;background:#FAF8F4;padding:24px;color:#1F1916;">'
        '<div style="max-width:460px;margin:0 auto;background:#FFFFFF;border:1px solid #E5DDD0;border-radius:12px;overflow:hidden;">'
        '<div style="background:#1F1916;padding:18px 24px;border-bottom:2px solid #C8A870;">'
        '<h1 style="margin:0;color:#FAF8F4;font-size:20px;font-weight:600;">Food Hotel Chandru</h1>'
        '<p style="margin:4px 0 0;color:#C8A870;font-size:12px;">Email Verification Code</p>'
        '</div><div style="padding:24px;">'
        f'<p style="margin:0 0 12px;font-size:14px;">Hello <strong>{safe_name}</strong>,</p>'
        '<p style="margin:0 0 16px;font-size:13px;color:#66594F;line-height:1.5;">'
        'Use the 6-digit code below to verify your email address and complete your customer sign-up:</p>'
        '<div style="background:#F2ECE1;border:1px solid #C8A870;border-radius:10px;padding:16px;text-align:center;margin:0 0 16px;">'
        f'<span style="font-family:Courier New,monospace;font-size:30px;font-weight:700;letter-spacing:0.35em;color:#1F1916;">{safe_code}</span>'
        '</div>'
        '<p style="margin:0;font-size:12px;color:#66594F;">This code expires in <strong>5 minutes</strong>. Never share your OTP with anyone.</p>'
        '</div></div></div>'
    )

    api_error_reason = None
    if api_key.startswith('xsmtpsib-'):
        api_error_reason = (
            'BREVO_API_KEY currently contains an SMTP key (starts with xsmtpsib-). Please replace it with a Brevo REST API key starting with xkeysib-.'
        )
    elif api_key:
        payload = {
            'sender': {'name': sender_name, 'email': sender_email},
            'to': [{'email': to_email, 'name': to_name}],
            'subject': subject,
            'textContent': text_content,
            'htmlContent': html_content,
        }
        try:
            req = urllib.request.Request(
                'https://api.brevo.com/v3/smtp/email',
                data=json.dumps(payload).encode('utf-8'),
                headers={
                    'api-key': api_key,
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                },
                method='POST',
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                if 200 <= resp.status < 300:
                    return True, None
            api_error_reason = 'Could not send OTP email via Brevo API.'
        except urllib.error.HTTPError as exc:
            err_body = ''
            try:
                err_body = exc.read().decode('utf-8', errors='ignore').lower()
            except Exception:
                pass
            if 'authorised_ips' in err_body or 'unrecognised ip' in err_body or 'unrecognized ip' in err_body:
                api_error_reason = (
                    'Brevo blocked this server IP address. Open Brevo → Security → Authorised IPs and either disable IP blocking for API keys or add this server IP.'
                )
            elif 'permission_denied' in err_body or 'not authorized for resource' in err_body:
                api_error_reason = (
                    'This Brevo API key does not have permission to send emails. Generate a key with transactional email send permission.'
                )
            elif 'sender' in err_body:
                api_error_reason = (
                    'Brevo rejected the sender email. Make sure BREVO_SENDER_EMAIL is verified under Brevo → Senders & IP.'
                )
            elif exc.code == 401 or 'key not found' in err_body or 'unauthorized' in err_body:
                api_error_reason = 'Brevo API key was rejected. Please check BREVO_API_KEY.'
            else:
                api_error_reason = 'Could not send OTP email via Brevo API.'
        except Exception:
            api_error_reason = 'Unable to reach Brevo email service.'

    if smtp_login and smtp_key:
        try:
            msg = EmailMessage()
            msg['Subject'] = subject
            msg['From'] = f'{sender_name} <{sender_email}>'
            msg['To'] = to_email
            msg.set_content(text_content)
            msg.add_alternative(html_content, subtype='html')
            with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as server:
                server.starttls()
                server.login(smtp_login, smtp_key)
                server.send_message(msg)
            return True, None
        except Exception:
            return False, (
                api_error_reason
                or 'SMTP email delivery failed (cloud hosts like Render free tier block SMTP ports). Please set BREVO_API_KEY instead.'
            )

    return False, api_error_reason or 'Email OTP service is not configured yet.'


def _safe_user(user: CustomerAccount):
    return {
        'id': user.id,
        'name': user.name,
        'mobile': user.mobile,
        'email': user.email or '',
        'address': user.address,
        'pincode': user.pincode or '626112',
        'role': user.role,
        'createdAt': user.created_at.isoformat(),
    }


def _detect_image_ext(raw_bytes: bytes):
    if len(raw_bytes) >= 3 and raw_bytes[:3] == b'\xff\xd8\xff':
        return '.jpg'
    if len(raw_bytes) >= 8 and raw_bytes[:8] == b'\x89PNG\r\n\x1a\n':
        return '.png'
    if len(raw_bytes) >= 6 and raw_bytes[:6] in (b'GIF87a', b'GIF89a'):
        return '.gif'
    if len(raw_bytes) >= 12 and raw_bytes[:4] == b'RIFF' and raw_bytes[8:12] == b'WEBP':
        return '.webp'
    return None


def _sanitize_image_url(raw):
    if raw is None or not isinstance(raw, str):
        return ''
    trimmed = raw.strip()
    if not trimmed:
        return ''
    if trimmed.startswith('/static/orders/images/') or UPLOADED_IMAGE_PATH_RE.match(trimmed):
        return trimmed
    try:
        parsed = urlparse(trimmed)
        if parsed.scheme in ('http', 'https') and parsed.netloc:
            return trimmed
    except Exception:
        pass
    return None


def _rating_stats_map():
    rows = Review.objects.values('dish_id').annotate(avg=Avg('rating'), cnt=Count('id'))
    return {r['dish_id']: (round(float(r['avg'] or 0), 1), int(r['cnt'] or 0)) for r in rows}


def _format_dish(dish: Dish, rating_map=None):
    avg, cnt = (rating_map or {}).get(dish.id, (0.0, 0))
    return {
        'id': dish.id,
        'name': dish.name,
        'category': dish.category,
        'menuSection': dish.menu_section or 'House Specials',
        'price': float(dish.price),
        'description': dish.description,
        'imageUrl': dish.image_url or None,
        'visualMotif': dish.visual_motif or 'dosa',
        'isAvailable': bool(dish.is_available),
        'isSpecial': bool(dish.is_special),
        'createdAt': dish.created_at.isoformat(),
        'avgRating': avg,
        'reviewCount': cnt,
    }


def _format_order(order: Order, include_reviews_for_user=None):
    review_map = {}
    if include_reviews_for_user is not None:
        for rev in Review.objects.filter(order=order, customer=include_reviews_for_user):
            review_map[rev.dish_id] = {'rating': rev.rating, 'comment': rev.comment}
    items = []
    for it in order.items.all().order_by('id'):
        items.append({
            'id': it.id,
            'dishId': it.dish_id,
            'dishName': it.dish_name,
            'optionsText': it.options_text or '',
            'unitPrice': float(it.unit_price),
            'quantity': int(it.quantity),
            'lineTotal': float(it.line_total),
            'userReview': review_map.get(it.dish_id) if it.dish_id else None,
        })
    return {
        'id': order.id,
        'userId': order.customer_id,
        'customerName': order.customer_name,
        'customerMobile': order.customer_mobile,
        'deliveryAddress': order.delivery_address,
        'paymentMethod': order.payment_method or 'cod',
        'paymentStatus': order.payment_status or 'Unpaid',
        'totalAmount': float(order.total_amount),
        'status': order.status,
        'cancelReason': order.cancel_reason or '',
        'createdAt': order.created_at.isoformat(),
        'items': items,
    }


def _format_combo(combo: ComboPack, dish_map=None):
    if dish_map is None:
        rm = _rating_stats_map()
        dish_map = {d.id: _format_dish(d, rm) for d in Dish.objects.all()}
    try:
        raw_items = json.loads(combo.items_json or '[]')
    except Exception:
        raw_items = []
    items = []
    original_total = 0.0
    cover_image = dish_map.get(combo.cover_dish_id, {}).get('imageUrl') if combo.cover_dish_id else None
    for entry in raw_items:
        did = int(entry.get('dishId') or 0)
        qty = max(1, min(20, int(entry.get('quantity') or 1)))
        dish_obj = dish_map.get(did)
        if not dish_obj:
            continue
        if not cover_image and dish_obj.get('imageUrl'):
            cover_image = dish_obj['imageUrl']
        original_total += dish_obj['price'] * qty
        items.append({'dishId': did, 'quantity': qty, 'dish': dish_obj})
    discount = float(combo.discount_amount or 0)
    final_price = max(0.0, round(original_total - discount, 2))
    return {
        'id': combo.id,
        'title': combo.title,
        'description': combo.description,
        'coverDishId': combo.cover_dish_id,
        'coverImageUrl': cover_image,
        'discountAmount': discount,
        'originalTotal': round(original_total, 2),
        'finalPrice': final_price,
        'isAvailable': bool(combo.is_available),
        'createdAt': combo.created_at.isoformat(),
        'items': items,
    }


def _require_auth(request):
    user = _get_current_user(request)
    if not user:
        return None, JsonResponse({'error': 'Please log in to continue.'}, status=401)
    return user, None


def _require_owner(request):
    user, err = _require_auth(request)
    if err:
        return None, err
    if user.role != 'owner':
        return None, JsonResponse({'error': 'Owner privileges are required for this action.'}, status=403)
    return user, None


@ensure_csrf_cookie
def app_shell_view(request):
    ensure_seeded()
    return render(request, 'orders/index.html')


def api_health(_request):
    ensure_seeded()
    return JsonResponse({'status': 'ok', 'backend': 'django-sqlite3'})


def api_store_status(_request):
    ensure_seeded()
    return JsonResponse({'isOpen': is_kitchen_open()})


@require_http_methods(['PATCH'])
def api_admin_store_status(request):
    _, err = _require_owner(request)
    if err:
        return err
    body = _json_body(request)
    is_open = bool(body.get('isOpen', True))
    set_kitchen_open(is_open)
    return JsonResponse({'isOpen': is_open})


def api_dishes(request):
    ensure_seeded()
    include_unavailable = request.GET.get('includeUnavailable') == '1'
    qs = Dish.objects.all() if include_unavailable else Dish.objects.filter(is_available=True)
    rm = _rating_stats_map()
    return JsonResponse({'dishes': [_format_dish(d, rm) for d in qs]})


def api_dish_reviews(_request, dish_id: int):
    ensure_seeded()
    revs = Review.objects.filter(dish_id=dish_id).order_by('-id')[:30]
    return JsonResponse({
        'reviews': [
            {
                'id': r.id,
                'dishId': r.dish_id,
                'userName': r.user_name,
                'rating': r.rating,
                'comment': r.comment,
                'createdAt': r.created_at.isoformat(),
            }
            for r in revs
        ]
    })


@require_http_methods(['POST'])
def api_submit_review(request):
    user, err = _require_auth(request)
    if err:
        return err
    body = _json_body(request)
    order_id = int(body.get('orderId') or 0)
    dish_id = int(body.get('dishId') or 0)
    rating = int(body.get('rating') or 0)
    comment = (body.get('comment') or '').strip()[:280]
    if rating < 1 or rating > 5:
        return JsonResponse({'error': 'Rating must be between 1 and 5 stars.'}, status=400)
    order = Order.objects.filter(id=order_id, customer=user).first()
    if not order:
        return JsonResponse({'error': 'Order not found.'}, status=404)
    if order.status != 'Delivered':
        return JsonResponse({'error': 'You can rate dishes after delivery.'}, status=400)
    if not OrderItem.objects.filter(order=order, dish_id=dish_id).exists():
        return JsonResponse({'error': 'Dish not found in this order.'}, status=400)
    Review.objects.update_or_create(
        dish_id=dish_id,
        order=order,
        customer=user,
        defaults={'user_name': user.name, 'rating': rating, 'comment': comment},
    )
    return JsonResponse({'ok': True, 'rating': rating, 'comment': comment})


def api_combos(request):
    ensure_seeded()
    include_unavailable = request.GET.get('includeUnavailable') == '1'
    qs = ComboPack.objects.all() if include_unavailable else ComboPack.objects.filter(is_available=True)
    rm = _rating_stats_map()
    dish_map = {d.id: _format_dish(d, rm) for d in Dish.objects.all()}
    return JsonResponse({'combos': [_format_combo(c, dish_map) for c in qs]})


def api_auth_me(request):
    ensure_seeded()
    user = _get_current_user(request)
    return JsonResponse({'user': _safe_user(user) if user else None})


@require_http_methods(['POST'])
def api_auth_email_otp_request(request):
    ensure_seeded()
    body = _json_body(request)
    name = (body.get('name') or '').strip()
    mobile = _normalize_mobile(body.get('mobile'))
    email = _normalize_email(body.get('email'))
    address = (body.get('address') or '').strip()
    pincode = re.sub(r'\D', '', str(body.get('pincode') or ''))[:6]
    password = str(body.get('password') or '')
    confirm_password = str(body.get('confirmPassword') or '')

    if len(name) < 2 or len(name) > 80:
        return JsonResponse({'error': 'Please enter your full name (2–80 characters).'}, status=400)
    if not re.match(r'^[6-9]\d{9}$', mobile):
        return JsonResponse({'error': 'Please enter a valid 10-digit Indian mobile number.'}, status=400)
    if not EMAIL_RE.match(email) or len(email) > 160:
        return JsonResponse({'error': 'Please enter a valid email address for OTP verification.'}, status=400)
    if len(address) < 5 or len(address) > 250:
        return JsonResponse({'error': 'Please enter your complete delivery address.'}, status=400)
    if pincode not in get_serviceable_pincodes():
        return JsonResponse({'error': f'Sorry, we currently deliver only around Palayampatti. Pincode {pincode or "(blank)"} is outside our delivery zone.'}, status=400)
    pw_err = _validate_strong_password(password)
    if pw_err:
        return JsonResponse({'error': pw_err}, status=400)
    if password != confirm_password:
        return JsonResponse({'error': 'Password confirmation does not match.'}, status=400)
    if CustomerAccount.objects.filter(mobile=mobile).exists():
        return JsonResponse({'error': 'This mobile number is already registered. Please log in.'}, status=409)
    if CustomerAccount.objects.filter(email=email).exclude(email='').exists():
        return JsonResponse({'error': 'This email address is already registered. Please log in instead.'}, status=409)

    ip = request.META.get('REMOTE_ADDR') or 'unknown'
    if (
        _is_rate_limited(f'eotp-email:{email}', 3, 600)
        or _is_rate_limited(f'eotp-mob:{mobile}', 3, 600)
        or _is_rate_limited(f'eotp-ip:{ip}', 10, 600)
    ):
        return JsonResponse({'error': 'Too many OTP requests. Please wait a few minutes and try again.'}, status=429)

    if not _has_brevo_config():
        return JsonResponse(
            {'error': 'Email OTP is not configured yet. Please add BREVO_API_KEY and BREVO_SENDER_EMAIL in your server environment variables.'},
            status=503,
        )

    code = str(secrets.randbelow(900000) + 100000)
    sent_ok, err_reason = _send_brevo_email_otp(email, name, code)
    if not sent_ok:
        return JsonResponse({'error': err_reason or 'Unable to send OTP email right now.'}, status=502)

    now = timezone.now()
    OtpVerification.objects.filter(used_at__isnull=True, email=email).update(used_at=now)
    OtpVerification.objects.filter(used_at__isnull=True, mobile=mobile).update(used_at=now)
    challenge = OtpVerification.objects.create(
        mobile=mobile,
        email=email,
        otp_hash=make_password(code),
        desk_code_enc='',
        delivery_mode='brevo_email',
        attempts=0,
        max_attempts=5,
        expires_at=now + OTP_TTL,
    )

    return JsonResponse({
        'challengeId': challenge.id,
        'email': email,
        'expiresInSeconds': int(OTP_TTL.total_seconds()),
        'message': f'A 6-digit verification code has been sent to {email}. Please check your inbox (and spam folder).',
    }, status=201)


@require_http_methods(['POST'])
def api_auth_signup(request):
    ensure_seeded()
    body = _json_body(request)
    name = (body.get('name') or '').strip()
    mobile = _normalize_mobile(body.get('mobile'))
    email = _normalize_email(body.get('email'))
    address = (body.get('address') or '').strip()
    pincode = re.sub(r'\D', '', str(body.get('pincode') or ''))[:6]
    password = str(body.get('password') or '')
    confirm_password = str(body.get('confirmPassword') or '')
    challenge_id = int(body.get('otpChallengeId') or 0)
    otp_code = re.sub(r'\D', '', str(body.get('otpCode') or ''))

    if len(name) < 2 or len(name) > 80:
        return JsonResponse({'error': 'Please enter your full name (2–80 characters).'}, status=400)
    if not re.match(r'^[6-9]\d{9}$', mobile):
        return JsonResponse({'error': 'Please enter a valid 10-digit Indian mobile number.'}, status=400)
    if not EMAIL_RE.match(email) or len(email) > 160:
        return JsonResponse({'error': 'Please enter a valid email address.'}, status=400)
    if len(address) < 5 or len(address) > 250:
        return JsonResponse({'error': 'Please enter your complete delivery address.'}, status=400)
    if pincode not in get_serviceable_pincodes():
        return JsonResponse({'error': f'Sorry, we currently deliver only around Palayampatti. Pincode {pincode or "(blank)"} is outside our delivery zone.'}, status=400)
    pw_err = _validate_strong_password(password)
    if pw_err:
        return JsonResponse({'error': pw_err}, status=400)
    if password != confirm_password:
        return JsonResponse({'error': 'Password confirmation does not match.'}, status=400)
    if challenge_id <= 0 or not re.match(r'^\d{6}$', otp_code):
        return JsonResponse({'error': 'Please enter the 6-digit OTP code sent to your email.'}, status=400)

    otp_row = OtpVerification.objects.filter(id=challenge_id, mobile=mobile, email=email).first()
    if not otp_row or otp_row.used_at is not None:
        return JsonResponse({'error': 'OTP request is invalid or already used. Please request a new code.'}, status=400)
    if otp_row.expires_at < timezone.now():
        otp_row.used_at = timezone.now()
        otp_row.save(update_fields=['used_at'])
        return JsonResponse({'error': 'This OTP has expired. Please request a new email OTP.'}, status=400)
    if otp_row.attempts >= otp_row.max_attempts:
        otp_row.used_at = timezone.now()
        otp_row.save(update_fields=['used_at'])
        return JsonResponse({'error': 'Too many incorrect OTP attempts. Please request a new code.'}, status=429)
    if not check_password(otp_code, otp_row.otp_hash):
        otp_row.attempts += 1
        otp_row.save(update_fields=['attempts'])
        rem = max(0, otp_row.max_attempts - otp_row.attempts)
        return JsonResponse({'error': f'Incorrect OTP code. {rem} attempt(s) remaining.'}, status=401)
    if CustomerAccount.objects.filter(mobile=mobile).exists():
        return JsonResponse({'error': 'This mobile number is already registered. Please log in.'}, status=409)
    if CustomerAccount.objects.filter(email=email).exclude(email='').exists():
        return JsonResponse({'error': 'This email address is already registered. Please log in instead.'}, status=409)

    now = timezone.now()
    with transaction.atomic():
        otp_row.verified_at = now
        otp_row.used_at = now
        otp_row.save(update_fields=['verified_at', 'used_at'])
        user = CustomerAccount.objects.create(
            name=name,
            mobile=mobile,
            email=email,
            address=address,
            pincode=pincode,
            pin_hash=make_password(password),
            token_version=1,
            role='customer',
        )
    request.session['chandru_user_id'] = user.id
    request.session['chandru_token_version'] = user.token_version
    return JsonResponse({'user': _safe_user(user)}, status=201)


@require_http_methods(['POST'])
def api_auth_login(request):
    ensure_seeded()
    body = _json_body(request)
    mobile = _normalize_mobile(body.get('mobile'))
    password = str(body.get('password') or '')

    if not re.match(r'^[6-9]\d{9}$', mobile):
        return JsonResponse({'error': 'Please enter a valid 10-digit mobile number.'}, status=400)
    ip = request.META.get('REMOTE_ADDR') or 'unknown'
    if _is_rate_limited(f'login:{ip}:{mobile}', 10, 600):
        return JsonResponse({'error': 'Too many login attempts. Please wait a few minutes and try again.'}, status=429)

    user = CustomerAccount.objects.filter(mobile=mobile).first()
    if not user:
        return JsonResponse({'error': 'Account not found. Please sign up first.'}, status=401)

    if user.role == 'owner':
        env_pw = (os.environ.get('ADMIN_PASSWORD') or '').strip()
        if env_pw:
            if not password or not hmac.compare_digest(password, env_pw):
                return JsonResponse({'error': 'Invalid owner password.'}, status=401)
            request.session['chandru_user_id'] = user.id
            request.session['chandru_token_version'] = user.token_version or 1
            return JsonResponse({'user': _safe_user(user)})
        if not user.pin_hash:
            return JsonResponse({
                'requiresOwnerSetup': True,
                'ownerName': user.name,
                'mobile': user.mobile,
            })

    if not password:
        return JsonResponse({'error': 'Please enter your password.'}, status=400)
    if not user.pin_hash or not check_password(password, user.pin_hash):
        return JsonResponse({'error': 'Incorrect mobile number or password.'}, status=401)

    request.session['chandru_user_id'] = user.id
    request.session['chandru_token_version'] = user.token_version or 1
    return JsonResponse({'user': _safe_user(user)})


@require_http_methods(['POST'])
def api_auth_claim_owner_pin(request):
    ensure_seeded()
    env_pw = (os.environ.get('ADMIN_PASSWORD') or '').strip()
    if env_pw:
        return JsonResponse({'error': 'Owner password is managed via server configuration.'}, status=409)
    body = _json_body(request)
    mobile = _normalize_mobile(body.get('mobile'))
    password = str(body.get('password') or '')
    confirm_password = str(body.get('confirmPassword') or '')

    user = CustomerAccount.objects.filter(mobile=mobile, role='owner').first()
    if not user:
        return JsonResponse({'error': 'Owner account not found.'}, status=404)
    if user.pin_hash:
        return JsonResponse({'error': 'Owner password is already configured. Please log in.'}, status=409)
    pw_err = _validate_strong_password(password)
    if pw_err:
        return JsonResponse({'error': pw_err}, status=400)
    if password != confirm_password:
        return JsonResponse({'error': 'Password confirmation does not match.'}, status=400)

    user.pin_hash = make_password(password)
    user.token_version = (user.token_version or 1) + 1
    user.save(update_fields=['pin_hash', 'token_version'])
    request.session['chandru_user_id'] = user.id
    request.session['chandru_token_version'] = user.token_version
    return JsonResponse({'user': _safe_user(user)})


@require_http_methods(['POST'])
def api_auth_logout(request):
    request.session.flush()
    return JsonResponse({'ok': True})


@require_http_methods(['PUT'])
def api_auth_profile(request):
    user, err = _require_auth(request)
    if err:
        return err
    body = _json_body(request)
    name = (body.get('name') or '').strip()
    address = (body.get('address') or '').strip()
    pincode = re.sub(r'\D', '', str(body.get('pincode') or ''))[:6]
    if len(name) < 2 or len(name) > 80:
        return JsonResponse({'error': 'Name must be between 2 and 80 characters.'}, status=400)
    if len(address) < 6 or len(address) > 250:
        return JsonResponse({'error': 'Please enter your full address.'}, status=400)
    if pincode not in get_serviceable_pincodes():
        return JsonResponse({'error': f'Pincode {pincode or "(blank)"} is outside our delivery area.'}, status=400)

    user.name = name
    user.address = address
    user.pincode = pincode
    user.save(update_fields=['name', 'address', 'pincode'])
    return JsonResponse({'user': _safe_user(user)})


@require_http_methods(['GET', 'POST'])
def api_orders(request):
    user, err = _require_auth(request)
    if err:
        return err

    if request.method == 'GET':
        orders = Order.objects.filter(customer=user).prefetch_related('items').order_by('-id')
        return JsonResponse({'orders': [_format_order(o, include_reviews_for_user=user) for o in orders]})

    # POST: Place order
    if not is_kitchen_open():
        return JsonResponse({'error': 'Kitchen is currently closed. New orders are temporarily paused.'}, status=400)

    body = _json_body(request)
    raw_items = body.get('items')
    if not isinstance(raw_items, list) or len(raw_items) == 0:
        return JsonResponse({'error': 'Your cart is empty.'}, status=400)

    order_type = 'takeaway' if body.get('orderType') == 'takeaway' else 'delivery'
    payment_method = body.get('paymentMethod') if body.get('paymentMethod') in VALID_PAYMENT_METHODS else 'cod'
    delivery_address = (body.get('deliveryAddress') or '').strip()[:250]
    delivery_pincode = re.sub(r'\D', '', str(body.get('deliveryPincode') or user.pincode or ''))[:6]

    if order_type == 'delivery':
        if len(delivery_address) < 6:
            return JsonResponse({'error': 'Please provide a complete delivery address.'}, status=400)
        if delivery_pincode not in get_serviceable_pincodes():
            return JsonResponse({'error': f'Delivery unavailable for pincode {delivery_pincode or "(blank)"}.'}, status=400)
    else:
        if not delivery_address:
            delivery_address = 'Self-pickup at Food Hotel Chandru counter, Madurai Rd, Palayampatti'

    addon_map = get_addon_price_map()
    prepared_items = []
    total_amount = Decimal('0.00')

    for entry in raw_items:
        dish_id = int(entry.get('dishId') or 0)
        qty = max(1, min(50, int(entry.get('quantity') or 1)))
        dish = Dish.objects.filter(id=dish_id, is_available=True).first()
        if not dish:
            return JsonResponse({'error': 'One or more dishes in your cart are unavailable.'}, status=400)

        opts = []
        spice = entry.get('spiceLevel')
        if isinstance(spice, str) and spice in VALID_SPICE_LEVELS:
            opts.append(spice)

        addon_total = Decimal('0.00')
        addon_ids = entry.get('addonIds')
        if isinstance(addon_ids, list):
            seen = set()
            for aid in addon_ids:
                if isinstance(aid, str) and aid in addon_map and aid not in seen:
                    seen.add(aid)
                    info = addon_map[aid]
                    opts.append(info['label'])
                    addon_total += Decimal(str(info['price']))

        unit_price = dish.price + addon_total
        line_total = unit_price * qty
        total_amount += line_total
        prepared_items.append({
            'dish': dish,
            'dish_name': dish.name,
            'options_text': ', '.join(opts)[:240],
            'unit_price': unit_price,
            'quantity': qty,
            'line_total': line_total,
        })

    with transaction.atomic():
        order = Order.objects.create(
            customer=user,
            customer_name=user.name,
            customer_mobile=user.mobile,
            delivery_address=delivery_address,
            payment_method=payment_method,
            payment_status='Unpaid',
            total_amount=total_amount,
            status='Pending',
        )
        OrderItem.objects.bulk_create([
            OrderItem(
                order=order,
                dish=p['dish'],
                dish_name=p['dish_name'],
                options_text=p['options_text'],
                unit_price=p['unit_price'],
                quantity=p['quantity'],
                line_total=p['line_total'],
            )
            for p in prepared_items
        ])

    return JsonResponse({'order': _format_order(order, include_reviews_for_user=user)}, status=201)


@require_http_methods(['POST'])
def api_order_cancel(request, order_id: int):
    user, err = _require_auth(request)
    if err:
        return err
    order = Order.objects.filter(id=order_id, customer=user).first()
    if not order:
        return JsonResponse({'error': 'Order not found.'}, status=404)
    if order.status != 'Pending':
        return JsonResponse({'error': 'Only pending orders can be cancelled.'}, status=400)
    if timezone.now() - order.created_at > ORDER_MODIFY_WINDOW:
        return JsonResponse({'error': 'The 2-minute cancellation window has expired.'}, status=400)

    body = _json_body(request)
    reason = (body.get('reason') or '').strip()[:240]
    if len(reason) < 3:
        return JsonResponse({'error': 'Please provide a reason for cancelling.'}, status=400)

    order.status = 'Cancelled'
    order.cancel_reason = reason
    order.save(update_fields=['status', 'cancel_reason'])
    return JsonResponse({'order': _format_order(order, include_reviews_for_user=user)})


@require_http_methods(['PATCH'])
def api_order_edit(request, order_id: int):
    user, err = _require_auth(request)
    if err:
        return err
    order = Order.objects.filter(id=order_id, customer=user).prefetch_related('items').first()
    if not order:
        return JsonResponse({'error': 'Order not found.'}, status=404)
    if order.status != 'Pending':
        return JsonResponse({'error': 'Only pending orders can be edited.'}, status=400)
    if timezone.now() - order.created_at > ORDER_MODIFY_WINDOW:
        return JsonResponse({'error': 'The 2-minute edit window has expired.'}, status=400)

    body = _json_body(request)
    raw_items = body.get('items')
    if not isinstance(raw_items, list) or len(raw_items) == 0:
        return JsonResponse({'error': 'Order must have at least one dish, or cancel the order instead.'}, status=400)

    existing_map = {it.id: it for it in order.items.all()}
    new_items = []
    total_amount = Decimal('0.00')
    for entry in raw_items:
        qty = max(1, min(50, int(entry.get('quantity') or 1)))
        ex_id = entry.get('existingItemId')
        if ex_id and int(ex_id) in existing_map:
            prev = existing_map[int(ex_id)]
            line_total = prev.unit_price * qty
            total_amount += line_total
            new_items.append(OrderItem(
                order=order,
                dish=prev.dish,
                dish_name=prev.dish_name,
                options_text=prev.options_text,
                unit_price=prev.unit_price,
                quantity=qty,
                line_total=line_total,
            ))
        else:
            did = int(entry.get('dishId') or 0)
            dish = Dish.objects.filter(id=did, is_available=True).first()
            if not dish:
                return JsonResponse({'error': 'Selected dish is no longer available.'}, status=400)
            line_total = dish.price * qty
            total_amount += line_total
            new_items.append(OrderItem(
                order=order,
                dish=dish,
                dish_name=dish.name,
                options_text='',
                unit_price=dish.price,
                quantity=qty,
                line_total=line_total,
            ))

    with transaction.atomic():
        order.items.all().delete()
        OrderItem.objects.bulk_create(new_items)
        order.total_amount = total_amount
        order.save(update_fields=['total_amount'])

    return JsonResponse({'order': _format_order(order, include_reviews_for_user=user)})


def api_admin_summary(request):
    _, err = _require_owner(request)
    if err:
        return err
    ensure_seeded()
    active_orders = Order.objects.exclude(status='Cancelled')
    today_local = timezone.localdate()
    today_orders = [o for o in active_orders if timezone.localtime(o.created_at).date() == today_local]

    total_revenue = float(active_orders.aggregate(s=Sum('total_amount'))['s'] or 0)
    today_revenue = round(sum(float(o.total_amount) for o in today_orders), 2)
    pending_count = Order.objects.filter(status__in=['Pending', 'Preparing', 'Ready']).count()
    total_orders = Order.objects.count()

    breakdown = {
        'today': {'cod': 0.0, 'upi': 0.0, 'counter': 0.0, 'paid': 0.0, 'unpaid': 0.0},
        'allTime': {'cod': 0.0, 'upi': 0.0, 'counter': 0.0, 'paid': 0.0, 'unpaid': 0.0},
    }
    for o in active_orders:
        amt = float(o.total_amount)
        pm = o.payment_method if o.payment_method in VALID_PAYMENT_METHODS else 'cod'
        ps = 'paid' if o.payment_status == 'Paid' else 'unpaid'
        breakdown['allTime'][pm] = round(breakdown['allTime'][pm] + amt, 2)
        breakdown['allTime'][ps] = round(breakdown['allTime'][ps] + amt, 2)
        if timezone.localtime(o.created_at).date() == today_local:
            breakdown['today'][pm] = round(breakdown['today'][pm] + amt, 2)
            breakdown['today'][ps] = round(breakdown['today'][ps] + amt, 2)

    top_rows = (
        OrderItem.objects.exclude(order__status='Cancelled')
        .values('dish_name')
        .annotate(qty=Sum('quantity'), rev=Sum('line_total'))
        .order_by('-qty', '-rev')[:10]
    )
    return JsonResponse({
        'summary': {
            'totalRevenue': round(total_revenue, 2),
            'todayRevenue': today_revenue,
            'totalOrders': total_orders,
            'activeOrders': pending_count,
            'totalCustomers': CustomerAccount.objects.filter(role='customer').count(),
            'totalDishes': Dish.objects.count(),
            'topDishes': [
                {'dishName': r['dish_name'], 'portions': int(r['qty'] or 0), 'revenue': round(float(r['rev'] or 0), 2)}
                for r in top_rows
            ],
            'paymentBreakdown': breakdown,
        }
    })


def api_admin_orders(request):
    _, err = _require_owner(request)
    if err:
        return err
    orders = Order.objects.all().prefetch_related('items').order_by('-id')[:200]
    return JsonResponse({'orders': [_format_order(o) for o in orders]})


@require_http_methods(['PATCH'])
def api_admin_order_status(request, order_id: int):
    _, err = _require_owner(request)
    if err:
        return err
    status_val = (_json_body(request).get('status') or '').strip()
    if status_val not in VALID_STATUSES:
        return JsonResponse({'error': 'Invalid order status.'}, status=400)
    order = Order.objects.filter(id=order_id).first()
    if not order:
        return JsonResponse({'error': 'Order not found.'}, status=404)
    order.status = status_val
    order.save(update_fields=['status'])
    return JsonResponse({'order': _format_order(order)})


@require_http_methods(['PATCH'])
def api_admin_order_payment(request, order_id: int):
    _, err = _require_owner(request)
    if err:
        return err
    ps = (_json_body(request).get('paymentStatus') or '').strip()
    if ps not in VALID_PAYMENT_STATUSES:
        return JsonResponse({'error': 'Invalid payment status.'}, status=400)
    order = Order.objects.filter(id=order_id).first()
    if not order:
        return JsonResponse({'error': 'Order not found.'}, status=404)
    order.payment_status = ps
    order.save(update_fields=['payment_status'])
    return JsonResponse({'order': _format_order(order)})


def api_admin_customers(request):
    _, err = _require_owner(request)
    if err:
        return err
    rows = (
        CustomerAccount.objects.filter(role='customer')
        .annotate(order_count=Count('orders'))
        .order_by('-id')
    )
    return JsonResponse({
        'customers': [
            {
                'id': c.id,
                'name': c.name,
                'mobile': c.mobile,
                'email': c.email or '',
                'address': c.address,
                'pincode': c.pincode or '626112',
                'orderCount': int(c.order_count or 0),
                'createdAt': c.created_at.isoformat(),
            }
            for c in rows
        ]
    })


@require_http_methods(['POST'])
def api_admin_reset_customer_pin(request, customer_id: int):
    _, err = _require_owner(request)
    if err:
        return err
    body = _json_body(request)
    new_password = str(body.get('newPassword') or body.get('newPin') or '')
    pw_err = _validate_strong_password(new_password)
    if pw_err:
        return JsonResponse({'error': pw_err}, status=400)
    customer = CustomerAccount.objects.filter(id=customer_id, role='customer').first()
    if not customer:
        return JsonResponse({'error': 'Customer not found.'}, status=404)
    customer.pin_hash = make_password(new_password)
    customer.token_version = (customer.token_version or 1) + 1
    customer.save(update_fields=['pin_hash', 'token_version'])
    return JsonResponse({'ok': True, 'customer': {'id': customer.id, 'name': customer.name, 'mobile': customer.mobile}})


@require_http_methods(['POST'])
def api_admin_upload_image(request):
    _, err = _require_owner(request)
    if err:
        return err
    data_url = _json_body(request).get('dataUrl')
    if not isinstance(data_url, str):
        return JsonResponse({'error': 'Please select an image file to upload.'}, status=400)

    m = DATA_URL_RE.match(data_url.strip())
    if not m:
        return JsonResponse({'error': 'Invalid image format. Use JPG, PNG, WebP, or GIF.'}, status=400)
    declared_mime = m.group(1).lower()
    if declared_mime not in ALLOWED_UPLOAD_MIMES:
        return JsonResponse({'error': 'Only JPG, PNG, WebP, and GIF images are allowed.'}, status=400)

    try:
        raw_bytes = base64.b64decode(re.sub(r'\s+', '', m.group(2)), validate=True)
    except Exception:
        return JsonResponse({'error': 'Corrupted image data.'}, status=400)

    if len(raw_bytes) == 0 or len(raw_bytes) > MAX_IMAGE_UPLOAD_BYTES:
        return JsonResponse({'error': 'Image size must be between 1 byte and 4 MB.'}, status=400)

    ext = _detect_image_ext(raw_bytes)
    if not ext:
        return JsonResponse({'error': 'File does not match a valid JPG, PNG, WebP, or GIF image.'}, status=400)

    base_dir = Path(settings.MEDIA_ROOT).resolve()
    base_dir.mkdir(parents=True, exist_ok=True)
    safe_name = f'{secrets.token_hex(16)}{ext}'
    target_path = (base_dir / safe_name).resolve()
    if base_dir not in target_path.parents:
        return JsonResponse({'error': 'Invalid upload destination.'}, status=400)

    try:
        target_path.write_bytes(raw_bytes)
    except OSError:
        return JsonResponse({'error': 'Could not save image on the server. Check folder permissions.'}, status=500)
    return JsonResponse({'url': f'/uploads/{safe_name}'}, status=201)


@require_http_methods(['POST'])
def api_admin_create_dish(request):
    _, err = _require_owner(request)
    if err:
        return err
    body = _json_body(request)
    name = (body.get('name') or '').strip()
    cat = body.get('category')
    section = (body.get('menuSection') or 'House Specials').strip()[:60] or 'House Specials'
    desc = (body.get('description') or '').strip()
    try:
        price = Decimal(str(body.get('price')))
    except (InvalidOperation, TypeError):
        price = Decimal('-1')

    if len(name) < 2 or len(name) > 90:
        return JsonResponse({'error': 'Dish name must be 2–90 characters.'}, status=400)
    if cat not in VALID_CATEGORIES:
        return JsonResponse({'error': 'Category must be veg, non-veg, or snacks.'}, status=400)
    if price <= 0 or price > 10000:
        return JsonResponse({'error': 'Price must be a valid positive number up to ₹10,000.'}, status=400)
    if len(desc) < 4 or len(desc) > 400:
        return JsonResponse({'error': 'Description must be 4–400 characters.'}, status=400)

    raw_img = body.get('imageUrl')
    safe_img = _sanitize_image_url(raw_img)
    if isinstance(raw_img, str) and raw_img.strip() and safe_img is None:
        return JsonResponse({'error': 'Local file paths (like C:\\...) cannot be loaded by browsers. Please use the "Upload Photo from Device" button or a valid https:// URL.'}, status=400)

    motif = 'dosa' if cat == 'veg' else 'biryani' if cat == 'non-veg' else 'vada-coffee'
    dish = Dish.objects.create(
        name=name,
        category=cat,
        menu_section=section,
        price=round(price, 2),
        description=desc,
        image_url=safe_img or '',
        visual_motif=motif,
        is_available=body.get('isAvailable', True) is not False,
        is_special=bool(body.get('isSpecial', False)),
    )
    return JsonResponse({'dish': _format_dish(dish)}, status=201)


@require_http_methods(['PUT', 'DELETE'])
def api_admin_dish_detail(request, dish_id: int):
    _, err = _require_owner(request)
    if err:
        return err
    dish = Dish.objects.filter(id=dish_id).first()
    if not dish:
        return JsonResponse({'error': 'Dish not found.'}, status=404)

    if request.method == 'DELETE':
        dish.delete()
        return JsonResponse({'deletedId': dish_id})

    body = _json_body(request)
    if 'name' in body:
        name = (body.get('name') or '').strip()
        if len(name) < 2 or len(name) > 90:
            return JsonResponse({'error': 'Dish name must be 2–90 characters.'}, status=400)
        dish.name = name
    if 'category' in body:
        if body['category'] not in VALID_CATEGORIES:
            return JsonResponse({'error': 'Category must be veg, non-veg, or snacks.'}, status=400)
        dish.category = body['category']
    if 'menuSection' in body:
        dish.menu_section = (body.get('menuSection') or 'House Specials').strip()[:60] or 'House Specials'
    if 'price' in body:
        try:
            price = Decimal(str(body.get('price')))
        except (InvalidOperation, TypeError):
            price = Decimal('-1')
        if price <= 0 or price > 10000:
            return JsonResponse({'error': 'Price must be a valid positive number.'}, status=400)
        dish.price = round(price, 2)
    if 'description' in body:
        desc = (body.get('description') or '').strip()
        if len(desc) < 4 or len(desc) > 400:
            return JsonResponse({'error': 'Description must be 4–400 characters.'}, status=400)
        dish.description = desc
    if 'imageUrl' in body:
        raw_img = body.get('imageUrl')
        safe_img = _sanitize_image_url(raw_img)
        if isinstance(raw_img, str) and raw_img.strip() and safe_img is None:
            return JsonResponse({'error': 'Local file paths (like C:\\...) cannot be loaded by browsers. Please use the "Upload Photo from Device" button or a valid https:// URL.'}, status=400)
        dish.image_url = safe_img or ''
    if isinstance(body.get('isAvailable'), bool):
        dish.is_available = body['isAvailable']
    if isinstance(body.get('isSpecial'), bool):
        dish.is_special = body['isSpecial']

    dish.save()
    return JsonResponse({'dish': _format_dish(dish, _rating_stats_map())})


@require_http_methods(['POST'])
def api_admin_create_combo(request):
    _, err = _require_owner(request)
    if err:
        return err
    body = _json_body(request)
    title = (body.get('title') or '').strip()
    desc = (body.get('description') or '').strip()
    raw_items = body.get('items') if isinstance(body.get('items'), list) else []
    if len(title) < 2 or len(desc) < 4 or len(raw_items) == 0:
        return JsonResponse({'error': 'Enter a combo title, description, and at least one dish.'}, status=400)
    try:
        discount = max(Decimal('0'), Decimal(str(body.get('discountAmount') or 0)))
    except (InvalidOperation, TypeError):
        discount = Decimal('0')

    clean_items = []
    for entry in raw_items:
        did = int(entry.get('dishId') or 0)
        qty = max(1, min(20, int(entry.get('quantity') or 1)))
        if Dish.objects.filter(id=did).exists():
            clean_items.append({'dishId': did, 'quantity': qty})
    if not clean_items:
        return JsonResponse({'error': 'Please select valid dishes for the combo.'}, status=400)

    cover_id = body.get('coverDishId')
    cover = Dish.objects.filter(id=int(cover_id)).first() if cover_id else None
    combo = ComboPack.objects.create(
        title=title[:90],
        description=desc[:240],
        cover_dish=cover,
        discount_amount=round(discount, 2),
        items_json=json.dumps(clean_items),
        is_available=body.get('isAvailable', True) is not False,
    )
    return JsonResponse({'combo': _format_combo(combo)}, status=201)


@require_http_methods(['PUT', 'DELETE'])
def api_admin_combo_detail(request, combo_id: int):
    _, err = _require_owner(request)
    if err:
        return err
    combo = ComboPack.objects.filter(id=combo_id).first()
    if not combo:
        return JsonResponse({'error': 'Combo pack not found.'}, status=404)
    if request.method == 'DELETE':
        combo.delete()
        return JsonResponse({'deletedId': combo_id})

    body = _json_body(request)
    if 'title' in body:
        t_val = (body.get('title') or '').strip()
        if len(t_val) >= 2:
            combo.title = t_val[:90]
    if 'description' in body:
        d_val = (body.get('description') or '').strip()
        if len(d_val) >= 4:
            combo.description = d_val[:240]
    if 'discountAmount' in body:
        try:
            combo.discount_amount = max(Decimal('0'), round(Decimal(str(body.get('discountAmount') or 0)), 2))
        except (InvalidOperation, TypeError):
            pass
    if isinstance(body.get('isAvailable'), bool):
        combo.is_available = body['isAvailable']
    if isinstance(body.get('items'), list) and body['items']:
        clean_items = [
            {'dishId': int(e.get('dishId') or 0), 'quantity': max(1, min(20, int(e.get('quantity') or 1)))}
            for e in body['items']
            if Dish.objects.filter(id=int(e.get('dishId') or 0)).exists()
        ]
        if clean_items:
            combo.items_json = json.dumps(clean_items)
    if 'coverDishId' in body:
        cid = body.get('coverDishId')
        combo.cover_dish = Dish.objects.filter(id=int(cid)).first() if cid else None
    combo.save()
    return JsonResponse({'combo': _format_combo(combo)})


def _serialize_categories():
    ensure_seeded()
    saved = list(DishSection.objects.all())
    seen = {s.name.lower() for s in saved}
    result = [{'id': s.id, 'name': s.name, 'sortOrder': s.sort_order} for s in saved]
    for sec in Dish.objects.values_list('menu_section', flat=True).distinct():
        sec_clean = (sec or '').strip()
        if sec_clean and sec_clean.lower() not in seen:
            seen.add(sec_clean.lower())
            result.append({'id': 0, 'name': sec_clean, 'sortOrder': 999})
    return result


def api_categories(_request):
    return JsonResponse({'categories': _serialize_categories()})


@require_http_methods(['POST'])
def api_admin_create_category(request):
    _, err = _require_owner(request)
    if err:
        return err
    body = _json_body(request)
    name = (body.get('name') or '').strip()
    if len(name) < 2 or len(name) > 60:
        return JsonResponse({'error': 'Category name must be between 2 and 60 characters.'}, status=400)
    if DishSection.objects.filter(name__iexact=name).exists():
        return JsonResponse({'error': 'This category already exists.'}, status=409)
    next_order = DishSection.objects.count()
    sec = DishSection.objects.create(name=name, sort_order=next_order)
    return JsonResponse({
        'category': {'id': sec.id, 'name': sec.name, 'sortOrder': sec.sort_order},
        'categories': _serialize_categories(),
    }, status=201)


@require_http_methods(['DELETE'])
def api_admin_delete_category(request, cat_id: int):
    _, err = _require_owner(request)
    if err:
        return err
    sec = DishSection.objects.filter(id=cat_id).first()
    if not sec:
        return JsonResponse({'error': 'Category not found.'}, status=404)
    in_use = Dish.objects.filter(menu_section__iexact=sec.name).count()
    if in_use > 0:
        return JsonResponse(
            {'error': f'Cannot delete "{sec.name}" because {in_use} dish(es) use it. Move or delete those dishes first.'},
            status=400,
        )
    sec.delete()
    return JsonResponse({'deletedId': cat_id, 'categories': _serialize_categories()})

