from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('orders', '0004_dishsection'),
    ]

    operations = [
        migrations.AddField(
            model_name='customeraccount',
            name='token_version',
            field=models.PositiveIntegerField(default=1),
        ),
        migrations.CreateModel(
            name='OtpVerification',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('mobile', models.CharField(db_index=True, max_length=15)),
                ('otp_hash', models.CharField(max_length=255)),
                ('desk_code_enc', models.CharField(blank=True, default='', max_length=255)),
                ('delivery_mode', models.CharField(default='whatsapp_desk', max_length=24)),
                ('attempts', models.PositiveSmallIntegerField(default=0)),
                ('max_attempts', models.PositiveSmallIntegerField(default=5)),
                ('expires_at', models.DateTimeField()),
                ('verified_at', models.DateTimeField(blank=True, null=True)),
                ('used_at', models.DateTimeField(blank=True, null=True)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
            ],
            options={
                'ordering': ['-id'],
            },
        ),
    ]
