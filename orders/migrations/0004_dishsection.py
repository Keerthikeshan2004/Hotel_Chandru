from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('orders', '0003_full_upgrade'),
    ]

    operations = [
        migrations.CreateModel(
            name='DishSection',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('name', models.CharField(max_length=60, unique=True)),
                ('sort_order', models.PositiveIntegerField(default=0)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
            ],
            options={
                'ordering': ['sort_order', 'id'],
            },
        ),
    ]
