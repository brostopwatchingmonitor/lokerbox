<?php

namespace App\Http\Controllers;

use App\Services\LockerRentalService;
use App\Services\IoT\ESP32ServiceInterface;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Log;

class LockerRentalController extends Controller
{
    protected LockerRentalService $lockerRentalService;
    protected ESP32ServiceInterface $esp32Service;

    public function __construct(
        LockerRentalService $lockerRentalService,
        ESP32ServiceInterface $esp32Service
    ) {
        $this->lockerRentalService = $lockerRentalService;
        $this->esp32Service = $esp32Service;
    }

    /**
     * Create locker rental order and generate Midtrans Snap Token.
     */
    public function createOrder(Request $request): JsonResponse
    {
        $request->validate([
            'lockerSize' => 'required|string|in:Small,Large',
            'duration'   => 'required|integer|min:1',
            'price'      => 'required|numeric',
        ]);

        $user = Auth::user();
        if (!$user) {
            return response()->json([
                'success' => false,
                'error'   => 'User tidak terotentikasi.'
            ], 401);
        }

        $result = $this->lockerRentalService->createRentalOrder(
            $user,
            $request->lockerSize,
            (int)$request->duration,
            (float)$request->price
        );

        if (!$result['success']) {
            return response()->json($result, 400);
        }

        return response()->json($result);
    }

    /**
     * Handle asynchronous webhook notification from Midtrans.
     */
    public function handleNotification(Request $request): JsonResponse
    {
        Log::info('Webhook: Midtrans notification webhook triggered.');
        $payload = $request->all();

        $success = $this->lockerRentalService->handlePaymentWebhook($payload);

        if (!$success) {
            return response()->json([
                'success' => false,
                'error'   => 'Gagal memproses notifikasi pembayaran.'
            ], 400);
        }

        return response()->json(['success' => true]);
    }

    /**
     * Retrieve locker pickup code (verifies status synchronously if needed).
     */
    public function getPickupCode(string $orderId): JsonResponse
    {
        $result = $this->lockerRentalService->retrievePickupCode($orderId);
        return response()->json($result);
    }

    /**
     * Register a Card UID to a locker rental transaction (for simulated/hardware link).
     */
    public function registerCard(Request $request): JsonResponse
    {
        $request->validate([
            'orderId' => 'required|string',
            'cardUid' => 'required|string|min:4',
        ]);

        $result = $this->lockerRentalService->registerCard(
            $request->orderId,
            $request->cardUid
        );

        if (!$result['success']) {
            return response()->json($result, 400);
        }

        return response()->json($result);
    }

    /**
     * Receive RFID card tap from simulated UI or actual physical Arduino ESP32 scanner.
     */
    public function tapCard(Request $request): JsonResponse
    {
        $request->validate([
            'uid'       => 'required|string',
            'ldr_value' => 'required|integer',
        ]);

        Log::info("Arduino/Simulated Tap: Card UID [{$request->uid}], LDR value [{$request->ldr_value}]");

        $result = $this->esp32Service->simulateCardTap(
            $request->uid,
            (int)$request->ldr_value
        );

        return response()->json($result);
    }

    /**
     * Get active and pending sessions for the IoT simulator (Public/Developer helper).
     */
    public function getActiveSessions(): JsonResponse
    {
        $transactions = \App\Models\Transaction::whereIn('status', ['PENDING', 'ACTIVE'])
            ->get();

        $formatted = [];
        foreach ($transactions as $tx) {
            $stationId = isset($tx->box_reference['station_id']) ? (string)$tx->box_reference['station_id'] : '';
            $stationName = 'Station';
            $lockerId = 'Locker';
            $boxNumber = 1;

            if ($stationId) {
                $stationModel = \App\Models\LockerStation::find($stationId);
                if ($stationModel) {
                    $stationName = $stationModel->location_name;
                    if (isset($tx->box_reference['box_id'])) {
                        foreach ($stationModel->boxes as $box) {
                            if ((string)$box->box_id === (string)$tx->box_reference['box_id']) {
                                $lockerId = 'Locker ' . ($box->size_type === 'LARGE' ? 'Large' : 'Small') . ' #' . $box->box_number;
                                $boxNumber = $box->box_number;
                                break;
                            }
                        }
                    }
                }
            }

            $paymentRef = $tx->payments()->first()?->gateway_ref ?? (string)$tx->_id;

            $formatted[] = [
                'id' => (string)$tx->_id,
                'order_id' => $paymentRef,
                'locker_id' => $lockerId,
                'box_number' => $boxNumber,
                'station_id' => $stationId,
                'station_name' => $stationName,
                'status' => $tx->status,
                'card_uid' => $tx->card_uid ?? null,
            ];
        }

        return response()->json([
            'success' => true,
            'sessions' => $formatted
        ]);
    }


    /**
     * Retrieve borrowing history, statistics, and active rental status.
     */
    public function getHistory(Request $request): JsonResponse
    {
        $user = Auth::user();
        if (!$user) {
            return response()->json([
                'success' => false,
                'error'   => 'User tidak terotentikasi.'
            ], 401);
        }

        $result = $this->lockerRentalService->getHistory($user);
        return response()->json($result);
    }

    /**
     * Emergency reopen active locker if registration fails or card is missing.
     */
    public function reopenLocker(Request $request): JsonResponse
    {
        $request->validate([
            'orderId' => 'required|string',
        ]);

        $user = Auth::user();
        if (!$user) {
            return response()->json([
                'success' => false,
                'error'   => 'User tidak terotentikasi.'
            ], 401);
        }

        $result = $this->lockerRentalService->reopenLocker($user, $request->orderId);

        if (!$result['success']) {
            return response()->json($result, 400);
        }

        return response()->json($result);
    }
}
