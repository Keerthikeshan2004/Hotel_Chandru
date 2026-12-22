from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('orders', '0005_security_otp'),
    ]

    operations = [
        migrations.AddField(
            model_name='customeraccount',
            name='email',
            field=models.EmailField(blank=True, default='', max_length=160),
        ),
        migrations.AddField(
            model_name='otpverification',
            name='email',
            field=models.EmailField(blank=True, default='', max_length=160),
        ),
        migrations.AlterField(
            model_name='otpverification',
            name='delivery_mode',
            field=models.CharField(default='brevo_email', max_length=24),
        ),
    ]
