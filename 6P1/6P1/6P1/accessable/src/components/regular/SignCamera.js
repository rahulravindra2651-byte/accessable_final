import React, { useRef, useEffect, useState } from 'react';
import Webcam from 'react-webcam';
import { initializeGestureRecognizer, detectGestureFromImage, getStandardSignMeaning } from '../../utils/gestureLibrary';

const SignCamera = () => {
  const webcamRef = useRef(null);
  const [prediction, setPrediction] = useState('Loading AI...');
  const [hasMedia, setHasMedia] = useState(false);
  const [recognizerReady, setRecognizerReady] = useState(false);

  useEffect(() => {
    const initRecognizer = async () => {
      try {
        await initializeGestureRecognizer();
        setRecognizerReady(true);
      } catch (error) {
        console.error('Failed to initialize gesture recognizer:', error);
        setPrediction('AI initialization failed');
      }
    };
    initRecognizer();
  }, []);

  useEffect(() => {
    if (!hasMedia || !recognizerReady) return;

    const interval = setInterval(async () => {
      if (webcamRef.current?.video?.readyState === 4) {
        try {
          const gesture = await detectGestureFromImage(webcamRef.current.video);
          setPrediction(gesture);
        } catch (error) {
          console.error('Error detecting gesture:', error);
          setPrediction('Detection error');
        }
      }
    }, 500); // Check every 500ms

    return () => clearInterval(interval);
  }, [hasMedia, recognizerReady]);

  const [cameraError, setCameraError] = useState(null);
  const [retryKey, setRetryKey] = useState(0);

  const videoConstraints = {
    facingMode: "user"
  };

  useEffect(() => {
    const videoEl = webcamRef.current?.video;
    return () => {
      try {
        if (videoEl?.srcObject) {
          const stream = videoEl.srcObject;
          stream.getTracks?.().forEach(track => track.stop());
        }
      } catch (e) {
        console.warn('Error stopping video tracks:', e);
      }
    };
  }, []);

  const handleMediaError = (err) => {
    console.error('SignCamera webcam error:', err);
    setHasMedia(false);
    let message = 'Camera unavailable';
    if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
      message = 'Camera permission blocked. Please allow camera access in your browser address bar.';
    } else if (err?.name === 'NotReadableError' || err?.name === 'TrackStartError') {
      message = 'Could not start video source. Your camera is either locked by another application (Zoom, Teams, Discord, Camera app) or was temporarily held by the browser. Please close other camera apps and click Retry.';
    } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
      message = 'No camera found. Please connect a webcam.';
    } else if (err?.message) {
      message = `Camera error: ${err.message}`;
    }
    setCameraError(message);
    setPrediction('Camera unavailable');
  };

  const handleRetry = () => {
    try {
      if (webcamRef.current?.video?.srcObject) {
        const stream = webcamRef.current.video.srcObject;
        stream.getTracks?.().forEach(track => track.stop());
      }
    } catch (e) {
      // ignore
    }
    setCameraError(null);
    setPrediction('Loading AI...');
    setRetryKey(k => k + 1);
  };

  return (
    <div className="relative group rounded-[2.5rem] overflow-hidden shadow-2xl bg-slate-900 border-[10px] border-white min-h-[300px] flex items-center justify-center">
      {cameraError ? (
        <div className="p-8 text-center flex flex-col items-center justify-center space-y-4 max-w-md">
          <div className="w-16 h-16 rounded-full bg-red-500/20 text-red-400 flex items-center justify-center text-3xl font-black border-2 border-red-500">
            !
          </div>
          <h4 className="text-xl font-black text-white uppercase tracking-wider">Camera Unavailable</h4>
          <p className="text-sm text-yellow-300 font-bold">
            {cameraError}
          </p>
          <div className="text-xs text-slate-300 space-y-1 text-left bg-black/60 p-4 rounded-xl border border-white/20">
            <p className="font-bold text-white mb-1">Quick Fix Steps:</p>
            <p>1. Check the 🔒 or 🎥 camera icon in your browser address bar and set Camera to <strong>Allow</strong>.</p>
            <p>2. Ensure no other application (Zoom, Teams, Camera app) is using your webcam.</p>
          </div>
          <button
            onClick={handleRetry}
            className="px-6 py-3 bg-yellow-400 hover:bg-yellow-300 text-black font-black uppercase rounded-xl transition-all shadow-lg active:scale-95"
          >
            Retry Camera Access
          </button>
        </div>
      ) : (
        <Webcam 
          key={retryKey}
          ref={webcamRef} 
          audio={false}
          className="w-full aspect-video object-cover" 
          mirrored={true} 
          videoConstraints={videoConstraints}
          onUserMedia={() => {
            setHasMedia(true);
            setCameraError(null);
            setPrediction('Detecting hand signs...');
          }}
          onUserMediaError={handleMediaError}
        />
      )}
      
      {/* Floating Display Overlay */}
      {!cameraError && (
        <div className="absolute inset-x-4 bottom-4 glass-card p-6 rounded-3xl flex flex-col items-center justify-center border-t border-white/20 backdrop-blur-md bg-white/10">
          <p className="text-xs font-bold text-blue-400 uppercase tracking-widest mb-2">AI Interpretation</p>
          <h2 className="text-3xl font-black text-white uppercase tracking-tighter mb-1">
            {prediction}
          </h2>
          <p className="text-sm text-slate-200 font-medium">Standard Sign: {getStandardSignMeaning(prediction)}</p>
          <div className="mt-3 flex items-center gap-2">
            <div className={`w-2 h-2 ${hasMedia ? 'bg-green-400 animate-pulse' : 'bg-yellow-400'} rounded-full`}></div>
            <span className="text-xs text-slate-300">
              {hasMedia ? 'Live Recognition Active' : 'Waiting for video stream...'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

export default SignCamera;