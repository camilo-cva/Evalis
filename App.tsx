import React, { useState, useRef } from 'react';
import { AppState } from './types';
import AudioVisualizer from './components/AudioVisualizer';
import { transcribeAudio } from './services/geminiService';
import { 
  MicrophoneIcon, 
  StopIcon, 
  DocumentTextIcon, 
  ArrowDownTrayIcon,
  CpuChipIcon,
  UserGroupIcon
} from '@heroicons/react/24/solid';

const App: React.FC = () => {
  const [appState, setAppState] = useState<AppState>(AppState.IDLE);
  // We will visualize the mixed stream
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [transcription, setTranscription] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [duration, setDuration] = useState<number>(0);
  
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  
  // References to keep track of sources to clean up later
  const displayStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const mixedStreamRef = useRef<MediaStream | null>(null);

  const getSupportedMimeType = () => {
    const types = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4'
    ];
    for (const type of types) {
      if (MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    }
    return 'audio/webm'; // Fallback
  };

  const startCapture = async () => {
    try {
      setErrorMsg(null);
      
      // 1. Get Tab Audio (Remote / Entrevistado)
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true, // Required for tab capture
        audio: {
          echoCancellation: false, // Digital audio should be pure
          noiseSuppression: false,
          autoGainControl: false
        } 
      });

      // Verify audio track exists
      if (displayStream.getAudioTracks().length === 0) {
        displayStream.getTracks().forEach(t => t.stop());
        throw new Error("No se detectó audio en la pestaña. Asegúrate de marcar 'Compartir audio de la pestaña'.");
      }

      // 2. Get Microphone Audio (Local / Evaluador)
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true, // Prevent recording the speakers output
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      displayStreamRef.current = displayStream;
      micStreamRef.current = micStream;

      // 3. Mix Sources (Standard Mix)
      // Removing Spatial Panning in favor of standard mixing + acoustic detection
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      const audioContext = new AudioContextClass();
      audioContextRef.current = audioContext;

      const destination = audioContext.createMediaStreamDestination();

      const micSource = audioContext.createMediaStreamSource(micStream);
      const tabSource = audioContext.createMediaStreamSource(displayStream);
      
      // Connect both to destination evenly
      micSource.connect(destination);
      tabSource.connect(destination);

      const mixedStream = destination.stream;
      mixedStreamRef.current = mixedStream;
      setStream(mixedStream); // For visualizer

      // 4. Start Recording
      const mimeType = getSupportedMimeType();
      
      const mediaRecorder = new MediaRecorder(mixedStream, { 
        mimeType,
        audioBitsPerSecond: 128000
      });
      
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = handleRecordingStop;

      // If user stops sharing from the browser UI strip
      displayStream.getVideoTracks()[0].onended = () => {
        stopRecording();
      };

      mediaRecorder.start(1000);
      setAppState(AppState.RECORDING);
      
      const startTime = Date.now();
      timerRef.current = window.setInterval(() => {
        setDuration(Math.floor((Date.now() - startTime) / 1000));
      }, 1000);

    } catch (err: any) {
      console.error("Error starting capture:", err);
      stopTracks();
      setErrorMsg(err.message || "Error al iniciar la grabación.");
      setAppState(AppState.ERROR);
    }
  };

  const stopTracks = () => {
    // Stop Tab Stream
    if (displayStreamRef.current) {
      displayStreamRef.current.getTracks().forEach(track => track.stop());
      displayStreamRef.current = null;
    }
    // Stop Mic Stream
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach(track => track.stop());
      micStreamRef.current = null;
    }
    // Stop Mixed Stream
    if (mixedStreamRef.current) {
      mixedStreamRef.current.getTracks().forEach(track => track.stop());
      mixedStreamRef.current = null;
    }
    // Close Audio Context
    if (audioContextRef.current) {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    stopTracks();
    setStream(null);
    setAppState(AppState.PROCESSING);
  };

  const handleRecordingStop = async () => {
    try {
      const mimeType = mediaRecorderRef.current?.mimeType || 'audio/webm';
      const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });

      if (audioBlob.size === 0) {
        throw new Error("El archivo de audio está vacío.");
      }
      
      const text = await transcribeAudio(audioBlob);
      setTranscription(text);
      setAppState(AppState.COMPLETED);
    } catch (err: any) {
      console.error(err);
      setErrorMsg(err.message || "Error durante la transcripción.");
      setAppState(AppState.ERROR);
    }
  };

  const downloadTranscript = () => {
    const element = document.createElement("a");
    const file = new Blob([transcription], {type: 'text/plain'});
    element.href = URL.createObjectURL(file);
    element.download = `entrevista_log_${new Date().toISOString().slice(0,10)}.txt`;
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-slate-900 text-slate-200 flex flex-col items-center p-6">
      
      {/* Header */}
      <header className="w-full max-w-4xl flex justify-between items-center mb-10 border-b border-slate-700 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-indigo-600 rounded-lg flex items-center justify-center shadow-lg shadow-indigo-500/20">
            <MicrophoneIcon className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">Transcriptor EVALIS</h1>
            <p className="text-xs text-slate-400 font-medium tracking-wide uppercase">Evaluador de Entrevistas</p>
          </div>
        </div>
        {/* Removed the 'Modo Incógnito' badge as requested */}
      </header>

      {/* Main Content */}
      <main className="w-full max-w-3xl flex flex-col gap-8">
        
        {/* State: Idle / Instructions */}
        {appState === AppState.IDLE && (
          <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-8 text-center shadow-xl backdrop-blur-sm">
            <h2 className="text-xl font-semibold text-white mb-4">Nueva Sesión de Entrevista</h2>
            <p className="text-slate-400 mb-8 max-w-lg mx-auto leading-relaxed">
              El sistema detectará automáticamente los roles:
              <br/>
              <strong>Evaluador (Tú)</strong> vs <strong>Entrevistado (Invitado)</strong>.
              <br/><br/>
              <span className="text-indigo-400">Instrucciones:</span>
              <ul className="text-sm mt-2 space-y-1 text-slate-300">
                <li>1. Asegúrate de que el micrófono esté activo.</li>
                <li>2. Comparte la pestaña de la reunión con el audio activado.</li>
              </ul>
            </p>
            
            <button 
              onClick={startCapture}
              className="group relative inline-flex items-center justify-center px-8 py-3 text-base font-medium text-white bg-indigo-600 rounded-full hover:bg-indigo-500 transition-all duration-200 shadow-lg shadow-indigo-600/30 hover:shadow-indigo-600/50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-600 focus:ring-offset-slate-900"
            >
              <span className="absolute w-full h-full bg-indigo-400/20 rounded-full scale-110 opacity-0 group-hover:opacity-100 transition-opacity animate-pulse"></span>
              <MicrophoneIcon className="w-5 h-5 mr-2" />
              Iniciar Grabación
            </button>
          </div>
        )}

        {/* State: Recording */}
        {appState === AppState.RECORDING && (
          <div className="bg-slate-800 border border-slate-700 rounded-2xl p-6 shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-indigo-500 via-purple-500 to-indigo-500 animate-gradient"></div>
            
            <div className="flex justify-between items-center mb-6">
              <div className="flex items-center gap-3">
                <span className="relative flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500"></span>
                </span>
                <span className="text-red-400 font-mono font-bold tracking-wider">GRABANDO</span>
              </div>
              <div className="font-mono text-xl text-white font-variant-numeric tabular-nums">
                {formatTime(duration)}
              </div>
            </div>

            <AudioVisualizer stream={stream} isRecording={true} />
            <div className="flex justify-center mt-4">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-700 text-slate-300">
                <UserGroupIcon className="w-3 h-3 mr-1" />
                Detectando: Evaluador + Entrevistado
              </span>
            </div>

            <div className="mt-8 flex justify-center">
              <button 
                onClick={stopRecording}
                className="flex items-center px-6 py-2 bg-slate-700 hover:bg-red-500/10 hover:text-red-400 text-slate-300 border border-slate-600 hover:border-red-500/50 rounded-lg transition-all duration-200"
              >
                <StopIcon className="w-5 h-5 mr-2" />
                Detener y Transcribir
              </button>
            </div>
          </div>
        )}

        {/* State: Processing */}
        {appState === AppState.PROCESSING && (
          <div className="bg-slate-800 border border-slate-700 rounded-2xl p-12 text-center shadow-xl">
             <div className="flex flex-col items-center justify-center">
                <CpuChipIcon className="w-16 h-16 text-indigo-500 animate-pulse mb-6" />
                <h3 className="text-2xl font-bold text-white mb-2">Procesando Audio...</h3>
                <p className="text-slate-400">Identificando roles por firma acústica (Mic vs Sistema)...</p>
                <div className="mt-8 w-full max-w-md bg-slate-700 rounded-full h-2 overflow-hidden">
                  <div className="bg-indigo-500 h-2 rounded-full animate-progress-indeterminate"></div>
                </div>
             </div>
          </div>
        )}

        {/* State: Completed */}
        {appState === AppState.COMPLETED && (
          <div className="bg-slate-800 border border-slate-700 rounded-2xl shadow-xl flex flex-col h-[600px]">
            <div className="p-4 border-b border-slate-700 flex justify-between items-center bg-slate-800/80 backdrop-blur-md rounded-t-2xl sticky top-0 z-10">
              <div className="flex items-center gap-2">
                <DocumentTextIcon className="w-5 h-5 text-indigo-400" />
                <h3 className="font-semibold text-white">Transcripción Finalizada</h3>
              </div>
              <div className="flex gap-2">
                <button 
                  onClick={() => setAppState(AppState.IDLE)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-400 hover:text-white transition-colors"
                >
                  Nueva Grabación
                </button>
                <button 
                  onClick={downloadTranscript}
                  className="flex items-center px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium rounded-md transition-colors shadow-lg shadow-indigo-600/20"
                >
                  <ArrowDownTrayIcon className="w-4 h-4 mr-1.5" />
                  Descargar TXT
                </button>
              </div>
            </div>
            
            <div className="flex-1 overflow-y-auto p-6 bg-slate-900/50 font-mono text-sm leading-relaxed text-slate-300 whitespace-pre-wrap scrollbar-thin scrollbar-thumb-slate-700 scrollbar-track-transparent">
              {transcription}
            </div>
          </div>
        )}

        {/* State: Error */}
        {appState === AppState.ERROR && (
          <div className="bg-red-900/20 border border-red-500/50 rounded-2xl p-6 text-center">
            <h3 className="text-red-400 font-bold text-lg mb-2">Ocurrió un error</h3>
            <p className="text-red-200/80 mb-4">{errorMsg}</p>
            <button 
              onClick={() => setAppState(AppState.IDLE)}
              className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg transition-colors"
            >
              Intentar de nuevo
            </button>
          </div>
        )}

      </main>

      {/* Footer Instructions */}
      <footer className="mt-auto py-6 text-center text-slate-500 text-xs">
        <p>Esta aplicación diferencia voces por calidad de audio (Local vs Remoto).</p>
        <p className="mt-1">Tus datos son procesados de forma privada usando Google Gemini.</p>
      </footer>

      {/* Tailwind Animations */}
      <style>{`
        @keyframes progress-indeterminate {
          0% { width: 0%; margin-left: 0%; }
          50% { width: 50%; margin-left: 25%; }
          100% { width: 0%; margin-left: 100%; }
        }
        .animate-progress-indeterminate {
          animation: progress-indeterminate 1.5s infinite ease-in-out;
        }
      `}</style>
    </div>
  );
};

export default App;