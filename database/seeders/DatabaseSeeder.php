<?php

namespace Database\Seeders;

use App\Models\User;
use App\Models\LockerStation;
use App\Models\LockerBox;
use Illuminate\Database\Console\Seeds\WithoutModelEvents;
use Illuminate\Database\Seeder;
use MongoDB\BSON\ObjectId;

class DatabaseSeeder extends Seeder
{
    use WithoutModelEvents;

    /**
     * Seed the application's database.
     */
    public function run(): void
    {
        // User::factory(10)->create();

        if (User::where('email', 'test@example.com')->count() === 0) {
            User::factory()->create([
                'name' => 'Test User',
                'email' => 'test@example.com',
            ]);
        }

        // Seed 1 LockerStation if none exists
        if (LockerStation::count() === 0) {
            $station = LockerStation::create([
                'location_name' => 'Stasiun Loker Grand Indonesia',
                'location_geom' => [
                    'type' => 'Point',
                    'coordinates' => [106.8198, -6.1951] // [longitude, latitude]
                ],
                'connectivity_status' => 'ONLINE',
                'last_heartbeat' => now(),
            ]);

            // Embed 3 locker boxes
            $station->boxes()->create([
                'box_id' => (string) new ObjectId(),
                'box_number' => 1,
                'size_type' => 'SMALL',
                'is_available' => true,
                'door_status' => 'LOCKED',
                'price_per_hour' => 10000.00,
            ]);

            $station->boxes()->create([
                'box_id' => (string) new ObjectId(),
                'box_number' => 2,
                'size_type' => 'MEDIUM',
                'is_available' => true,
                'door_status' => 'LOCKED',
                'price_per_hour' => 15000.00,
            ]);

            $station->boxes()->create([
                'box_id' => (string) new ObjectId(),
                'box_number' => 3,
                'size_type' => 'LARGE',
                'is_available' => false,
                'door_status' => 'LOCKED',
                'price_per_hour' => 25000.00,
            ]);
        }
    }
}

