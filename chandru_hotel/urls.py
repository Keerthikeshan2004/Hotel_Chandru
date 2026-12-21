import re
from pathlib import Path
from django.conf import settings
from django.contrib import admin
from django.http import FileResponse, Http404
from django.urls import include, path

SAFE_UPLOAD_NAME_RE = re.compile(r'^[a-f0-9]{32}\.(jpg|png|webp|gif)$')
CONTENT_TYPES = {
    '.jpg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
}


def serve_uploaded_image(_request, filename):
    if not SAFE_UPLOAD_NAME_RE.match(filename):
        raise Http404('Image not found')
    base_dir = Path(settings.MEDIA_ROOT).resolve()
    target = (base_dir / filename).resolve()
    if base_dir not in target.parents or not target.is_file():
        raise Http404('Image not found')
    resp = FileResponse(open(target, 'rb'), content_type=CONTENT_TYPES.get(target.suffix, 'application/octet-stream'))
    resp['X-Content-Type-Options'] = 'nosniff'
    resp['Cache-Control'] = 'public, max-age=604800, immutable'
    return resp


urlpatterns = [
    path('django-admin/', admin.site.urls),
    path('uploads/<str:filename>', serve_uploaded_image, name='serve_uploaded_image'),
    path('', include('orders.urls')),
]
