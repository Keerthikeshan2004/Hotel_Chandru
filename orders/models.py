from django.db import models


class CustomerAccount(models.Model):
    ROLE_CHOICES = [
        ('customer', 'Customer'),
        ('owner', 'Owner'),
    ]

    name = models.CharField(max_length=80)
    mobile = models.CharField(max_length=15, unique=True)
    email = models.EmailField(max_length=160, blank=True, default='')
    address = models.CharField(max_length=250)
    pincode = models.CharField(max_length=6, default='626112')
    pin_hash = models.CharField(max_length=255, blank=True, default='')
    token_version = models.PositiveIntegerField(default=1)
    role = models.CharField(max_length=16, choices=ROLE_CHOICES, default='customer')
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f'{self.name} ({self.mobile})'


class Dish(models.Model):
    CATEGORY_CHOICES = [
        ('veg', 'Veg'),
        ('non-veg', 'Non-Veg'),
        ('snacks', 'Snacks'),
    ]

    name = models.CharField(max_length=90)
    category = models.CharField(max_length=16, choices=CATEGORY_CHOICES)
    menu_section = models.CharField(max_length=60, default='House Specials')
    price = models.DecimalField(max_digits=8, decimal_places=2)
    description = models.TextField(max_length=400)
    image_url = models.CharField(max_length=500, blank=True, default='')
    visual_motif = models.CharField(max_length=32, default='dosa')
    is_available = models.BooleanField(default=True)
    is_special = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['id']

    def __str__(self):
        return f'{self.name} (₹{self.price})'


class Order(models.Model):
    STATUS_CHOICES = [
        ('Pending', 'Pending'),
        ('Preparing', 'Preparing'),
        ('Ready', 'Ready'),
        ('Delivered', 'Delivered'),
        ('Cancelled', 'Cancelled'),
    ]
    PAYMENT_METHOD_CHOICES = [
        ('cod', 'Cash on Delivery'),
        ('counter', 'Pay at Pickup Counter'),
        ('upi', 'UPI / QR Code'),
    ]
    PAYMENT_STATUS_CHOICES = [
        ('Unpaid', 'Unpaid'),
        ('Paid', 'Paid'),
    ]

    customer = models.ForeignKey(CustomerAccount, on_delete=models.CASCADE, related_name='orders')
    customer_name = models.CharField(max_length=80)
    customer_mobile = models.CharField(max_length=15)
    delivery_address = models.CharField(max_length=250)
    payment_method = models.CharField(max_length=16, choices=PAYMENT_METHOD_CHOICES, default='cod')
    payment_status = models.CharField(max_length=16, choices=PAYMENT_STATUS_CHOICES, default='Unpaid')
    total_amount = models.DecimalField(max_digits=10, decimal_places=2)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='Pending')
    cancel_reason = models.CharField(max_length=240, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-id']

    def __str__(self):
        return f'Order #{self.id} - {self.customer_name}'


class OrderItem(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name='items')
    dish = models.ForeignKey(Dish, on_delete=models.SET_NULL, null=True, blank=True)
    dish_name = models.CharField(max_length=90)
    options_text = models.CharField(max_length=240, blank=True, default='')
    unit_price = models.DecimalField(max_digits=8, decimal_places=2)
    quantity = models.PositiveIntegerField()
    line_total = models.DecimalField(max_digits=10, decimal_places=2)

    def __str__(self):
        return f'{self.dish_name} x {self.quantity}'


class Review(models.Model):
    dish = models.ForeignKey(Dish, on_delete=models.CASCADE, related_name='reviews')
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name='reviews')
    customer = models.ForeignKey(CustomerAccount, on_delete=models.CASCADE, related_name='reviews')
    user_name = models.CharField(max_length=80)
    rating = models.PositiveSmallIntegerField()
    comment = models.CharField(max_length=280, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-id']
        constraints = [
            models.UniqueConstraint(fields=['dish', 'order', 'customer'], name='unique_dish_order_customer_review')
        ]


class ComboPack(models.Model):
    title = models.CharField(max_length=90)
    description = models.CharField(max_length=240)
    cover_dish = models.ForeignKey(Dish, on_delete=models.SET_NULL, null=True, blank=True)
    discount_amount = models.DecimalField(max_digits=8, decimal_places=2, default=0)
    items_json = models.TextField(default='[]')
    is_available = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['id']


class AppSetting(models.Model):
    key = models.CharField(max_length=80, unique=True)
    value = models.TextField(blank=True, default='')

    def __str__(self):
        return self.key


class DishSection(models.Model):
    name = models.CharField(max_length=60, unique=True)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['sort_order', 'id']

    def __str__(self):
        return self.name


class OtpVerification(models.Model):
    mobile = models.CharField(max_length=15, db_index=True)
    email = models.EmailField(max_length=160, blank=True, default='')
    otp_hash = models.CharField(max_length=255)
    desk_code_enc = models.CharField(max_length=255, blank=True, default='')
    delivery_mode = models.CharField(max_length=24, default='brevo_email')
    attempts = models.PositiveSmallIntegerField(default=0)
    max_attempts = models.PositiveSmallIntegerField(default=5)
    expires_at = models.DateTimeField()
    verified_at = models.DateTimeField(null=True, blank=True)
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-id']

    def __str__(self):
        return f'OTP #{self.id} ({self.mobile})'


