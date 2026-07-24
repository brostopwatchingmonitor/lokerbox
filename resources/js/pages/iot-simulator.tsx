import { Head, Link } from '@inertiajs/react';
import React, { useState, useEffect, useRef } from 'react';
import { 
    Cpu, 
    Wifi, 
    Database, 
    RefreshCw, 
    CreditCard, 
    Unlock, 
    Lock, 
    Volume2, 
    VolumeX, 
    Sun, 
    CheckCircle, 
    AlertTriangle, 
    HelpCircle,
    ArrowLeft
} from 'lucide-react';

interface ActiveSession {
    id: string;
    order_id: string;
    locker_id: string;
    box_number: number;
    station_id: string;
    station_name: string;
    status: string;
    card_uid: string | null;
}

export default function IotSimulator() {
    // Simulator states
    const [sessions, setSessions] = useState<ActiveSession[]>([]);
    const [selectedSession, setSelectedSession] = useState<ActiveSession | null>(null);
    const [loadingSessions, setLoadingSessions] = useState<boolean>(false);
    const [cardUidInput, setCardUidInput] = useState<string>('A1B2C3D4');
    const [ldrValue, setLdrValue] = useState<number>(850); // Raw LDR: 0 (Terang) - 1024 (Gelap)
    const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
    
    // Hardware State Machine representation
    const [currentState, setCurrentState] = useState<'STANDBY' | 'READY_TO_REGISTER' | 'FIRST_OPEN' | 'ACTIVE_RENTAL' | 'FINAL_OPEN'>('STANDBY');
    const [servoAngle, setServoAngle] = useState<number>(0); // 0 = Locked, 90 = Unlocked
    const [ledRed, setLedRed] = useState<boolean>(false);
    const [ledGreen, setLedGreen] = useState<boolean>(false);
    const [buzzerActive, setBuzzerActive] = useState<boolean>(false);
    const [buzzerMessage, setBuzzerMessage] = useState<string>('');
    const [espLog, setEspLog] = useState<string[]>([]);
    const [actionLoading, setActionLoading] = useState<boolean>(false);
    const [tapResult, setTapResult] = useState<{ success: boolean; message: string; unlock?: boolean } | null>(null);

    // Auto lock timer
    const [countdown, setCountdown] = useState<number | null>(null);
    const timerRef = useRef<NodeJS.Timeout | null>(null);

    // Audio Context for buzzer simulation
    const playBuzzerTone = (frequency: number, durationMs: number, repeat: number = 1) => {
        if (!soundEnabled) return;
        try {
            const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
            if (!AudioContext) return;
            const ctx = new AudioContext();
            
            let count = 0;
            const playSound = () => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'square'; // Buzz sound
                osc.frequency.setValueAtTime(frequency, ctx.currentTime);
                
                gain.gain.setValueAtTime(0.1, ctx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + durationMs / 1000);
                
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start();
                osc.stop(ctx.currentTime + durationMs / 1000);
                
                count++;
                if (count < repeat) {
                    setTimeout(playSound, durationMs + 100);
                }
            };
            playSound();
        } catch (e) {
            console.error('Audio beep failed', e);
        }
    };

    // Log message to ESP console
    const logESP = (message: string) => {
        const time = new Date().toLocaleTimeString();
        setEspLog(prev => [`[${time}] ${message}`, ...prev.slice(0, 49)]);
    };

    // Fetch active sessions from DB
    const fetchSessions = async () => {
        setLoadingSessions(true);
        try {
            const response = await fetch('/api/arduino/active-sessions');
            const data = await response.json();
            if (data.success) {
                setSessions(data.sessions);
                logESP(`Sesi aktif berhasil dimuat: ${data.sessions.length} ditemukan.`);
            }
        } catch (error) {
            console.error('Error fetching sessions:', error);
            logESP('Gagal terhubung ke server untuk memuat sesi.');
        } finally {
            setLoadingSessions(false);
        }
    };

    // Load sessions on mount
    useEffect(() => {
        fetchSessions();
        logESP('ESP32 NodeMCU system initialized.');
        logESP('WiFi connected to batam (IP: 172.25.121.214)');
        logESP('MQTT client connected to broker (Port 1883)');
    }, []);

    // Sync state based on selected transaction
    useEffect(() => {
        if (!selectedSession) {
            setCurrentState('STANDBY');
            setLedRed(false);
            setLedGreen(false);
            setServoAngle(0);
            return;
        }

        logESP(`Memonitor sesi: Order ID ${selectedSession.order_id}`);

        if (selectedSession.status === 'PENDING') {
            setCurrentState('READY_TO_REGISTER');
            setLedRed(true);
            setLedGreen(false);
            setServoAngle(0);
            logESP('State: READY_TO_REGISTER. Menunggu kartu RFID didaftarkan...');
        } else if (selectedSession.status === 'ACTIVE') {
            if (!selectedSession.card_uid) {
                // Paid but card not registered yet
                setCurrentState('READY_TO_REGISTER');
                setLedRed(true);
                setLedGreen(false);
                setServoAngle(0);
                logESP('State: READY_TO_REGISTER. Menunggu kartu RFID didaftarkan...');
            } else {
                // Rental is running and locked
                setCurrentState('ACTIVE_RENTAL');
                setLedRed(true);
                setLedGreen(false);
                setServoAngle(0);
                logESP(`State: ACTIVE_RENTAL. Kartu terdaftar: ${selectedSession.card_uid}`);
            }
        }
    }, [selectedSession]);

    // Handle timer countdown for auto lock
    useEffect(() => {
        if (countdown === null) return;
        
        if (countdown <= 0) {
            setCountdown(null);
            // Trigger auto-lock
            setServoAngle(0);
            
            if (currentState === 'FIRST_OPEN') {
                setCurrentState('ACTIVE_RENTAL');
                setLedRed(true);
                setLedGreen(false);
                logESP('Timer Auto-Lock habis. Pintu loker terkunci otomatis (ACTIVE_RENTAL).');
                playBuzzerTone(1000, 300, 2); // Two beeps indicating lock
            } else if (currentState === 'FINAL_OPEN') {
                setCurrentState('STANDBY');
                setLedRed(false);
                setLedGreen(false);
                setSelectedSession(null);
                fetchSessions(); // Refresh list
                logESP('Sewa selesai. Pintu terkunci & sesi ditutup.');
                playBuzzerTone(800, 500, 1);
            }
            return;
        }

        // Buzzer warning in the last 5 seconds
        if (countdown <= 5) {
            setBuzzerActive(true);
            setBuzzerMessage('PERINGATAN AKAN TERKUNCI!');
            playBuzzerTone(2000, 100);
            setTimeout(() => setBuzzerActive(false), 100);
        }

        timerRef.current = setTimeout(() => {
            setCountdown(c => c !== null ? c - 1 : null);
        }, 1000);

        return () => {
            if (timerRef.current) clearTimeout(timerRef.current);
        };
    }, [countdown]);

    // Simulasikan Tap RFID Card
    const handleTapCard = async (uid: string) => {
        if (actionLoading) return;
        setActionLoading(true);
        setTapResult(null);
        
        // Visual feed
        setBuzzerActive(true);
        setBuzzerMessage('MEMBACA KARTU...');
        playBuzzerTone(1500, 150);
        
        logESP(`Membaca RFID UID: ${uid} (LDR Lux: ${ldrValue})`);

        try {
            // First tap: If session is pending/active and has no card, register it first
            if (selectedSession && !selectedSession.card_uid) {
                logESP(`Mengirim request registrasi kartu ${uid} untuk Order ${selectedSession.order_id}...`);
                const response = await fetch('/api/register-card', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                        'X-CSRF-TOKEN': (document.querySelector('meta[name="csrf-token"]') as any)?.content || ''
                    },
                    body: JSON.stringify({
                        orderId: selectedSession.order_id,
                        cardUid: uid
                    })
                });
                const registerData = await response.json();
                
                if (registerData.success) {
                    logESP(`Kartu ${uid} berhasil diregistrasikan di server.`);
                    // Update state to FIRST_OPEN
                    setCurrentState('FIRST_OPEN');
                    setLedRed(false);
                    setLedGreen(true);
                    setServoAngle(90);
                    setCountdown(60); // Auto-lock timer 1 minute
                    playBuzzerTone(2500, 500, 1); // Happy beep
                    
                    setTapResult({
                        success: true,
                        message: 'Kartu RFID berhasil didaftarkan! Solenoid terbuka 90°.'
                    });
                    
                    // Refresh selected session local data
                    setSelectedSession(prev => prev ? { ...prev, card_uid: uid, status: 'ACTIVE' } : null);
                } else {
                    logESP(`Registrasi gagal: ${registerData.error || 'Unknown error'}`);
                    playBuzzerTone(600, 200, 3); // Warning tone
                    setTapResult({
                        success: false,
                        message: registerData.error || 'Gagal mendaftarkan kartu.'
                    });
                }
            } else {
                // Normal tap (unlock request)
                logESP(`Mengirim tap signal RFID ke server...`);
                const response = await fetch('/api/arduino/tap-card', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                        'X-CSRF-TOKEN': (document.querySelector('meta[name="csrf-token"]') as any)?.content || ''
                    },
                    body: JSON.stringify({
                        uid: uid,
                        ldr_value: ldrValue
                    })
                });
                const tapData = await response.json();
                
                if (tapData.success && tapData.unlock) {
                    logESP(`Otorisasi Berhasil: ${tapData.message}`);
                    setCurrentState(selectedSession ? 'FINAL_OPEN' : 'FIRST_OPEN'); // If demo card, open
                    setLedRed(false);
                    setLedGreen(true);
                    setServoAngle(90);
                    setCountdown(60); // Auto-lock timer 1 minute
                    playBuzzerTone(2500, 500, 1);
                    
                    setTapResult({
                        success: true,
                        message: tapData.message,
                        unlock: true
                    });
                } else {
                    logESP(`Akses Ditolak: ${tapData.message}`);
                    playBuzzerTone(500, 150, 3); // Triple buzzer failure beeps
                    setTapResult({
                        success: false,
                        message: tapData.message,
                        unlock: false
                    });
                }
            }
        } catch (error) {
            console.error(error);
            logESP('Error koneksi saat melakukan tap kartu.');
            playBuzzerTone(500, 150, 3);
        } finally {
            setActionLoading(false);
            setTimeout(() => setBuzzerActive(false), 200);
        }
    };

    // Quick Tap helper
    const handleQuickSelectCard = (uid: string) => {
        setCardUidInput(uid);
    };

    return (
        <div className="min-h-screen bg-slate-950 text-slate-100 font-sans selection:bg-indigo-500 selection:text-white pb-12">
            <Head title="IoT ESP32 Smart Locker Simulator" />
            
            {/* Nav Header */}
            <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur-md sticky top-0 z-40 px-6 py-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                    <Link href="/dashboard" className="p-2 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-slate-200 transition">
                        <ArrowLeft className="w-5 h-5" />
                    </Link>
                    <div>
                        <h1 className="text-xl font-bold flex items-center gap-2 bg-gradient-to-r from-blue-400 via-indigo-400 to-purple-400 bg-clip-text text-transparent">
                            <Cpu className="text-blue-500 w-6 h-6 animate-pulse" /> IoT Smart Locker Simulator
                        </h1>
                        <p className="text-xs text-slate-400">Pengujian & Simulasi Perangkat Keras ESP32 Lokerbox</p>
                    </div>
                </div>
                
                <div className="flex items-center gap-4">
                    <button 
                        onClick={() => setSoundEnabled(!soundEnabled)}
                        className={`p-2 rounded-lg transition-all ${
                            soundEnabled ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30' : 'bg-slate-800 text-slate-500'
                        }`}
                        title={soundEnabled ? "Mute Buzzer Sound" : "Unmute Buzzer Sound"}
                    >
                        {soundEnabled ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
                    </button>
                    
                    <button
                        onClick={fetchSessions}
                        className="flex items-center gap-2 px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-200 text-xs font-semibold rounded-lg border border-slate-700 transition"
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${loadingSessions ? 'animate-spin' : ''}`} /> Sinkron Sesi
                    </button>
                </div>
            </header>

            <main className="max-w-7xl mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
                
                {/* KIRI: Visual Hardware Simulator (7 Columns) */}
                <section className="lg:col-span-7 space-y-6">
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl relative overflow-hidden">
                        {/* Glow effect */}
                        <div className="absolute -top-40 -left-40 w-80 h-80 bg-blue-500/5 blur-[120px] rounded-full pointer-events-none" />
                        
                        <div className="flex items-center justify-between mb-4 border-b border-slate-800 pb-3">
                            <h2 className="text-sm font-extrabold text-slate-300 uppercase tracking-widest flex items-center gap-2">
                                🛠️ Breadboard Circuit (Hardware)
                            </h2>
                            <div className="flex items-center gap-2">
                                <span className={`w-2.5 h-2.5 rounded-full ${
                                    currentState !== 'STANDBY' ? 'bg-emerald-500 animate-ping' : 'bg-slate-600'
                                }`} />
                                <span className="text-xs text-slate-400 font-mono">
                                    State: {currentState}
                                </span>
                            </div>
                        </div>

                        {/* Breadboard Wrapper */}
                        <div className="bg-slate-800/50 rounded-xl p-4 border border-slate-800/80 relative min-h-[380px] flex flex-col justify-between">
                            
                            {/* Breadboard Visual Component Grid */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
                                
                                {/* Kiri: ESP32 board & Buzzer & LEDs */}
                                <div className="space-y-4">
                                    {/* ESP32 Module */}
                                    <div className="bg-slate-900 border-2 border-slate-700 rounded-xl p-3.5 relative shadow-lg">
                                        <div className="absolute top-2 right-2 flex items-center gap-1.5">
                                            <Wifi className="w-4 h-4 text-emerald-400" />
                                            <span className="text-[9px] font-mono text-emerald-400">batam</span>
                                        </div>
                                        <div className="text-xs font-bold text-slate-300 flex items-center gap-1">
                                            <span className="w-1.5 h-1.5 rounded-full bg-blue-400" /> ESP32-WROOM-32
                                        </div>
                                        
                                        {/* OLED Screen */}
                                        <div className="mt-3 bg-black border border-slate-800 rounded p-2.5 h-24 font-mono text-[10px] text-[#00ff66] shadow-[inset_0_0_8px_rgba(0,255,102,0.15)] flex flex-col justify-between">
                                            <div>
                                                <div className="flex justify-between border-b border-[#00ff66]/20 pb-0.5 mb-1 font-bold">
                                                    <span>LOKER-BOX 01</span>
                                                    <span className="animate-pulse">● LIVE</span>
                                                </div>
                                                <p>IP: 172.25.121.214</p>
                                                <p>State: {currentState}</p>
                                                <p className="truncate">Sess: {selectedSession ? selectedSession.order_id.slice(-8) : 'NONE'}</p>
                                            </div>
                                            {countdown !== null && (
                                                <div className="text-right text-amber-400 font-extrabold flex justify-end gap-1 items-center">
                                                    <span className="animate-ping">⏳</span> SECS TO LOCK: {countdown}s
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Buzzer & LEDs Row */}
                                    <div className="flex gap-4">
                                        {/* Buzzer Component */}
                                        <div className="flex-1 bg-slate-900 border border-slate-800 rounded-xl p-3 flex flex-col items-center justify-center relative">
                                            <div className={`w-12 h-12 rounded-full bg-slate-950 border-2 border-slate-700 flex items-center justify-center shadow-lg relative ${
                                                buzzerActive ? 'animate-bounce border-amber-500' : ''
                                            }`}>
                                                <div className="w-4 h-4 rounded-full bg-slate-900 border border-slate-800" />
                                                
                                                {/* Buzzer wave effects */}
                                                {buzzerActive && (
                                                    <>
                                                        <div className="absolute inset-0 rounded-full border border-amber-500/80 animate-ping" />
                                                        <div className="absolute -inset-2 rounded-full border border-amber-500/40 animate-ping" style={{ animationDelay: '0.2s' }} />
                                                    </>
                                                )}
                                            </div>
                                            <span className="text-[10px] text-slate-400 mt-2 font-mono">BUZZER (D27)</span>
                                            {buzzerActive && (
                                                <span className="text-[9px] text-amber-400 font-extrabold absolute bottom-1">{buzzerMessage || 'BEEP!'}</span>
                                            )}
                                        </div>

                                        {/* LEDs Component */}
                                        <div className="flex-1 bg-slate-900 border border-slate-800 rounded-xl p-3 flex flex-col justify-around items-center">
                                            <div className="flex gap-4">
                                                {/* Red LED */}
                                                <div className="flex flex-col items-center">
                                                    <div 
                                                        className={`w-6 h-6 rounded-full transition-all duration-300 ${
                                                            ledRed 
                                                                ? 'bg-red-500 border-2 border-red-300 shadow-[0_0_15px_rgba(239,68,68,0.9)] scale-110' 
                                                                : 'bg-red-950 border border-red-900'
                                                        }`} 
                                                    />
                                                    <span className="text-[9px] text-slate-400 mt-1 font-mono">RED (D12)</span>
                                                </div>
                                                
                                                {/* Green LED */}
                                                <div className="flex flex-col items-center">
                                                    <div 
                                                        className={`w-6 h-6 rounded-full transition-all duration-300 ${
                                                            ledGreen 
                                                                ? 'bg-green-500 border-2 border-green-300 shadow-[0_0_15px_rgba(34,197,94,0.9)] scale-110' 
                                                                : 'bg-green-950 border border-green-900'
                                                        }`} 
                                                    />
                                                    <span className="text-[9px] text-slate-400 mt-1 font-mono">GRN (D14)</span>
                                                </div>
                                            </div>
                                            <span className="text-[10px] text-slate-400 font-mono mt-1">STATUS INDICATORS</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Kanan: RFID RC522 & Servo SG90 */}
                                <div className="space-y-4">
                                    {/* Servo SG90 Locker Motor */}
                                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col items-center">
                                        <div className="text-[10px] font-mono text-slate-400 mb-2 uppercase tracking-wide">
                                            Micro Servo SG90 (Pin D13) - Pintu Loker
                                        </div>
                                        
                                        {/* Physical Locker and Servo representation */}
                                        <div className="relative w-full h-32 bg-slate-950 border border-slate-800 rounded-lg flex items-center justify-center overflow-hidden">
                                            {/* Locker Door outline */}
                                            <div className={`absolute left-4 top-4 bottom-4 right-20 border-2 rounded-md transition-all duration-500 flex flex-col justify-between p-2 ${
                                                servoAngle === 90 
                                                    ? 'border-emerald-500/40 bg-emerald-500/5' 
                                                    : 'border-rose-500/40 bg-rose-500/5'
                                            }`}>
                                                <div className="text-[9px] font-bold text-slate-500">LOKER #1</div>
                                                <div className="flex items-center gap-1.5">
                                                    <span className={`w-2 h-2 rounded-full ${servoAngle === 90 ? 'bg-green-500' : 'bg-red-500'}`} />
                                                    <span className="text-[10px] font-bold">{servoAngle === 90 ? 'TERBUKA' : 'TERKUNCI'}</span>
                                                </div>
                                            </div>

                                            {/* Servo Body */}
                                            <div className="absolute right-4 w-12 h-16 bg-blue-600 rounded border border-blue-500 flex flex-col items-center justify-between p-1.5 shadow-md">
                                                <div className="w-6 h-6 bg-slate-800 rounded-full border border-slate-700 flex items-center justify-center relative">
                                                    {/* Arm rotates */}
                                                    <div 
                                                        className="absolute w-2 h-12 bg-white rounded-full transition-transform duration-500 origin-center shadow"
                                                        style={{ 
                                                            transform: `rotate(${servoAngle}deg)`,
                                                        }}
                                                    >
                                                        <div className="w-1.5 h-1.5 bg-blue-600 rounded-full absolute top-1 left-0.5" />
                                                        <div className="w-1.5 h-1.5 bg-blue-600 rounded-full absolute bottom-1 left-0.5" />
                                                    </div>
                                                </div>
                                                <span className="text-[8px] font-bold text-white">SG90</span>
                                            </div>
                                        </div>

                                        <div className="mt-2 flex justify-between w-full text-[10px] text-slate-400 font-mono">
                                            <span>Solenoid Angle: {servoAngle}°</span>
                                            <span className={servoAngle === 90 ? 'text-green-400 font-bold' : 'text-red-400'}>
                                                {servoAngle === 90 ? 'UNLOCKED' : 'LOCKED'}
                                            </span>
                                        </div>
                                    </div>

                                    {/* RFID RC522 Module */}
                                    <div className="bg-slate-900 border-2 border-indigo-900/60 rounded-xl p-4 flex flex-col items-center relative">
                                        <div className="text-[10px] font-mono text-indigo-400 mb-2 uppercase tracking-wide flex items-center gap-1">
                                            <CreditCard className="w-3.5 h-3.5" /> RFID Reader RC522
                                        </div>
                                        
                                        {/* RFID Tap Zone */}
                                        <div className="w-full h-28 bg-indigo-950/20 border border-dashed border-indigo-700/50 hover:border-indigo-500 rounded-lg flex flex-col items-center justify-center p-3 text-center cursor-pointer transition relative group overflow-hidden">
                                            <div className="absolute inset-0 bg-indigo-500/5 opacity-0 group-hover:opacity-100 transition" />
                                            <div className="text-3xl mb-1 group-hover:scale-110 transition duration-300">💳</div>
                                            <span className="text-xs font-bold text-indigo-300">Tap Kartu di Sini</span>
                                            <span className="text-[9px] text-slate-400 mt-1">Gunakan panel kanan untuk eksekusi tap</span>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* LDR Lux Sensor Slider */}
                            <div className="mt-6 pt-4 border-t border-slate-800 bg-slate-900/40 p-4 rounded-xl">
                                <div className="flex justify-between items-center mb-1.5">
                                    <label className="text-xs font-bold text-slate-300 flex items-center gap-1">
                                        <Sun className="w-4 h-4 text-amber-400" /> Sensor Cahaya LDR (Pin ADC)
                                    </label>
                                    <span className="text-xs font-mono text-slate-400">
                                        {ldrValue} ({ldrValue < 400 ? 'TERANG / Pintu Terbuka' : 'GELAP / Pintu Tertutup'})
                                    </span>
                                </div>
                                <input 
                                    type="range" 
                                    min="0" 
                                    max="1024" 
                                    value={ldrValue} 
                                    onChange={(e) => setLdrValue(parseInt(e.target.value))}
                                    className="w-full accent-indigo-500 bg-slate-800 rounded-lg h-2"
                                />
                                <div className="flex justify-between text-[9px] text-slate-500 mt-1 font-mono">
                                    <span>0 (Terang Maks)</span>
                                    <span>512 (Sedang)</span>
                                    <span>1024 (Gelap/Loker Tertutup)</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Serial Output Console */}
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-xl">
                        <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                            💻 ESP32 Serial Monitor (115200 bps)
                        </h3>
                        <div className="bg-black/80 rounded-xl p-3 h-48 overflow-y-auto font-mono text-xs text-blue-400 scrollbar-thin scrollbar-thumb-slate-800">
                            {espLog.length === 0 ? (
                                <p className="text-slate-600 italic">Mulai ketukan atau sinkronisasi untuk memicu log...</p>
                            ) : (
                                espLog.map((log, i) => (
                                    <div key={i} className="py-0.5 border-b border-slate-950/40">
                                        {log}
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </section>

                {/* KANAN: Control Dashboard & Interactive Actions (5 Columns) */}
                <section className="lg:col-span-5 space-y-6">
                    {/* Panel 1: Sesi Loker Aktif */}
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
                        <h3 className="text-sm font-extrabold text-slate-300 uppercase tracking-widest flex items-center gap-2">
                            <Database className="w-4 h-4 text-indigo-400" /> Sesi Pembayaran / Sewa Aktif
                        </h3>
                        <p className="text-xs text-slate-400">
                            Pilih transaksi yang ada di database untuk disimulasikan di perangkat ESP32.
                        </p>

                        {loadingSessions ? (
                            <div className="flex items-center justify-center py-6 text-slate-400 gap-2">
                                <RefreshCw className="w-4 h-4 animate-spin text-indigo-400" />
                                <span className="text-xs">Memuat data dari MongoDB...</span>
                            </div>
                        ) : sessions.length === 0 ? (
                            <div className="bg-slate-950 border border-slate-800 rounded-xl p-6 text-center">
                                <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto mb-2 animate-bounce" />
                                <h4 className="text-xs font-bold text-slate-300">Tidak ada sesi PENDING / ACTIVE</h4>
                                <p className="text-[10px] text-slate-500 mt-1 max-w-[280px] mx-auto">
                                    Silakan lakukan order & pembayaran sewa loker di tab <Link href="/dashboard" className="text-indigo-400 hover:underline">Sewa Loker</Link> terlebih dahulu untuk mendaftarkan transaksi baru.
                                </p>
                            </div>
                        ) : (
                            <div className="space-y-2.5 max-h-60 overflow-y-auto">
                                {sessions.map((session) => (
                                    <button
                                        key={session.id}
                                        onClick={() => setSelectedSession(session)}
                                        className={`w-full text-left p-3 rounded-xl border transition-all flex flex-col justify-between ${
                                            selectedSession?.id === session.id
                                                ? 'bg-indigo-600/10 border-indigo-500/80 shadow-md shadow-indigo-500/5'
                                                : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                                        }`}
                                    >
                                        <div className="flex justify-between items-start w-full">
                                            <div>
                                                <span className="font-extrabold text-xs text-slate-200">
                                                    {session.locker_id}
                                                </span>
                                                <span className="block text-[10px] text-slate-500">
                                                    Station: {session.station_name}
                                                </span>
                                            </div>
                                            <span className={`text-[9px] font-extrabold px-2 py-0.5 rounded-full ${
                                                session.status === 'ACTIVE' 
                                                    ? 'bg-green-500/10 text-green-400 border border-green-500/20' 
                                                    : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                                            }`}>
                                                {session.status}
                                            </span>
                                        </div>
                                        <div className="mt-2 pt-2 border-t border-slate-900/60 flex justify-between w-full text-[10px] text-slate-400 font-mono">
                                            <span>Ref: {session.order_id.slice(-10)}</span>
                                            <span>Card: {session.card_uid || 'BELUM TERDAFTAR'}</span>
                                        </div>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Panel 2: Simulasi RFID Card Tap */}
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
                        <h3 className="text-sm font-extrabold text-slate-300 uppercase tracking-widest flex items-center gap-2">
                            💳 Simulasikan Tap Kartu RFID
                        </h3>

                        <div className="space-y-4">
                            <div>
                                <label className="block text-xs font-semibold text-slate-400 mb-1.5">
                                    Pilih Kartu RFID / Isi UID Kustom
                                </label>
                                <div className="flex gap-2">
                                    <input
                                        type="text"
                                        value={cardUidInput}
                                        onChange={(e) => setCardUidInput(e.target.value.toUpperCase())}
                                        placeholder="CONTOH: A1B2C3D4"
                                        className="flex-1 bg-slate-950 border border-slate-850 rounded-xl px-3 py-2 text-xs font-mono text-indigo-400 focus:outline-none focus:border-indigo-500"
                                        disabled={actionLoading}
                                    />
                                    <button
                                        onClick={() => handleTapCard(cardUidInput)}
                                        disabled={actionLoading || (!selectedSession && cardUidInput !== '1A2B3C4D' && cardUidInput !== 'TESTCARD123')}
                                        className="bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white font-bold text-xs px-5 py-2.5 rounded-xl transition flex items-center gap-1.5 disabled:opacity-50 disabled:pointer-events-none"
                                    >
                                        Tap Kartu 💳
                                    </button>
                                </div>
                                {!selectedSession && cardUidInput !== '1A2B3C4D' && cardUidInput !== 'TESTCARD123' && (
                                    <span className="text-[10px] text-amber-500 mt-1 block">
                                        ⚠️ Pilih sesi aktif di atas terlebih dahulu atau gunakan Kartu Uji Coba Demo.
                                    </span>
                                )}
                            </div>

                            {/* Preset Cards */}
                            <div className="space-y-1.5">
                                <span className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                                    Pilihan Kartu Demo / Terdaftar:
                                </span>
                                <div className="grid grid-cols-2 gap-2">
                                    <button
                                        type="button"
                                        onClick={() => handleQuickSelectCard('1A2B3C4D')}
                                        className="p-2 bg-slate-950 border border-slate-800 rounded-lg text-left text-xs font-mono hover:border-slate-700 transition"
                                    >
                                        <span className="block text-[9px] text-slate-500">Kartu Demo</span>
                                        1A2B3C4D
                                    </button>
                                    {selectedSession?.card_uid && (
                                        <button
                                            type="button"
                                            onClick={() => handleQuickSelectCard(selectedSession.card_uid || '')}
                                            className="p-2 bg-indigo-950/20 border border-indigo-850 rounded-lg text-left text-xs font-mono hover:border-indigo-700 transition"
                                        >
                                            <span className="block text-[9px] text-indigo-400 font-bold">Kartu Terdaftar</span>
                                            {selectedSession.card_uid}
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => handleQuickSelectCard('F98A7B6C')}
                                        className="p-2 bg-slate-950 border border-slate-800 rounded-lg text-left text-xs font-mono hover:border-slate-700 transition"
                                    >
                                        <span className="block text-[9px] text-slate-500">Kartu Kustom A</span>
                                        F98A7B6C
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleQuickSelectCard('D4C3B2A1')}
                                        className="p-2 bg-slate-950 border border-slate-800 rounded-lg text-left text-xs font-mono hover:border-slate-700 transition"
                                    >
                                        <span className="block text-[9px] text-slate-500">Kartu Kustom B</span>
                                        D4C3B2A1
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* Visual Result Box */}
                        {tapResult && (
                            <div className={`mt-4 p-4 rounded-xl border text-xs flex gap-3 ${
                                tapResult.success
                                    ? 'bg-green-500/10 border-green-500/30 text-green-400'
                                    : 'bg-red-500/10 border-red-500/30 text-red-400'
                            }`}>
                                <div className="text-xl">
                                    {tapResult.success ? '✅' : '❌'}
                                </div>
                                <div className="space-y-1">
                                    <h4 className="font-extrabold">{tapResult.success ? 'Aksi Berhasil' : 'Akses Ditolak'}</h4>
                                    <p className="text-[11px] leading-relaxed text-slate-300">{tapResult.message}</p>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Panduan Integrasi */}
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-3.5 text-xs text-slate-300">
                        <h4 className="text-sm font-extrabold text-slate-200 uppercase tracking-widest flex items-center gap-1.5">
                            <HelpCircle className="w-4 h-4 text-blue-400" /> Cara Menguji Skenario
                        </h4>
                        <ol className="list-decimal list-inside space-y-2 text-slate-400">
                            <li>
                                Buka tab <Link href="/dashboard" className="text-indigo-400 hover:underline">Dashboard Utama</Link> di jendela browser Anda.
                            </li>
                            <li>
                                Lakukan sewa loker (pilih ukuran + durasi + bayar).
                            </li>
                            <li>
                                Setelah sukses membayar, kembali ke simulator ini dan klik <strong className="text-slate-300">Sinkron Sesi</strong>. Transaksi baru Anda akan muncul sebagai status <code className="bg-slate-950 px-1 py-0.5 rounded text-amber-400 text-[10px]">PENDING</code>.
                            </li>
                            <li>
                                Pilih transaksi tersebut, lalu masukkan UID kartu Anda di atas, dan klik <strong className="text-slate-300">Tap Kartu</strong>.
                            </li>
                            <li>
                                Kartu tersebut akan terdaftar secara dinamis, servo SG90 akan berputar ke 90° (Terbuka), LED hijau menyala, dan timer auto-lock 1 menit dimulai.
                            </li>
                            <li>
                                Uji pembukaan kembali (Opsi A: Klik tombol selesai sewa di dashboard, Opsi B: Tap kembali kartu setelah jeda waktu).
                            </li>
                        </ol>
                    </div>
                </section>
            </main>
        </div>
    );
}
