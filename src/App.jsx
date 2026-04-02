import React, { useState, useRef, useEffect } from 'react';
import MusicTempo from 'music-tempo';

// =========================================================
// BANCO DE DADOS LOCAL (IndexedDB) - O "LocalStorage" Maromba
// =========================================================
const initDB = () => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('AudioMixLabDB', 1);
    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('projects')) {
        db.createObjectStore('projects', { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

const saveProjectToDB = async (project) => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', 'readwrite');
    const store = tx.objectStore('projects');
    store.put(project);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
};

const loadProjectsFromDB = async () => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', 'readonly');
    const store = tx.objectStore('projects');
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

const deleteProjectFromDB = async (id) => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', 'readwrite');
    const store = tx.objectStore('projects');
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
};

// =========================================================
// FUNÇÕES DE EXPORTAÇÃO (.WAV)
// =========================================================
function audioBufferToWav(buffer) {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const format = 1; 
  const bitDepth = 16;
  
  let result;
  if (numChannels === 2) {
    result = interleave(buffer.getChannelData(0), buffer.getChannelData(1));
  } else {
    result = buffer.getChannelData(0);
  }
  return encodeWAV(result, format, sampleRate, numChannels, bitDepth);
}

function interleave(inputL, inputR) {
  const length = inputL.length + inputR.length;
  const result = new Float32Array(length);
  let index = 0, inputIndex = 0;
  while (index < length) {
    result[index++] = inputL[inputIndex];
    result[index++] = inputR[inputIndex];
    inputIndex++;
  }
  return result;
}

function encodeWAV(samples, format, sampleRate, numChannels, bitDepth) {
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + samples.length * bytesPerSample);
  const view = new DataView(buffer);

  const writeString = (view, offset, string) => {
    for (let i = 0; i < string.length; i++) view.setUint8(offset + i, string.charCodeAt(i));
  };

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + samples.length * bytesPerSample, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeString(view, 36, 'data');
  view.setUint32(40, samples.length * bytesPerSample, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    let s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return new Blob([view], { type: 'audio/wav' });
}

const SmartInput = ({ value, onValueChange, onCommit, className, disabled, min, max, step, placeholder }) => {
  const [localValue, setLocalValue] = useState(value);
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) setLocalValue(value);
  }, [value, isFocused]);

  const handleBlur = () => {
    setIsFocused(false);
    if (localValue === '' || localValue === null) {
      setLocalValue(value); 
      return;
    }
    let parsed = parseFloat(localValue);
    if (isNaN(parsed)) {
      parsed = value;
    } else {
      if (min !== undefined && parsed < min) parsed = min;
      if (max !== undefined && parsed > max) parsed = max;
    }
    setLocalValue(parsed);
    if (parsed !== value) {
      onValueChange(parsed);
      if (onCommit) onCommit();
    }
  };

  return (
    <input type="number" min={min} max={max} step={step} disabled={disabled} placeholder={placeholder} value={isFocused ? localValue : value} onFocus={() => setIsFocused(true)} onChange={(e) => setLocalValue(e.target.value)} onBlur={handleBlur} onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }} className={className} />
  );
};

const detectBPM = async (buffer) => {
  try {
    let audioData = [];
    if (buffer.numberOfChannels === 2) {
      const channel1Data = buffer.getChannelData(0);
      const channel2Data = buffer.getChannelData(1);
      const length = channel1Data.length;
      for (let i = 0; i < length; i++) {
        audioData[i] = (channel1Data[i] + channel2Data[i]) / 2;
      }
    } else {
      audioData = buffer.getChannelData(0);
    }
    const mt = new MusicTempo(audioData);
    return Math.round(mt.tempo); 
  } catch (err) {
    return 0; 
  }
};

const TrackWaveform = ({ buffer, trimStart, zoomScale, speed }) => {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!buffer) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    
    const realWidth = Math.max(1, Math.floor((buffer.duration / speed) * zoomScale));
    canvas.width = realWidth;
    canvas.height = 80; 

    const data = buffer.getChannelData(0);
    const step = Math.ceil(data.length / realWidth);
    const amp = canvas.height / 2;

    ctx.clearRect(0, 0, realWidth, canvas.height);
    ctx.beginPath();
    ctx.strokeStyle = '#a855f7'; 
    ctx.lineWidth = 1;

    for (let i = 0; i < realWidth; i++) {
      let min = 1.0; let max = -1.0;
      for (let j = 0; j < step; j++) {
        const datum = data[(i * step) + j];
        if (datum < min) min = datum;
        if (datum > max) max = datum;
      }
      ctx.moveTo(i, (1 + min) * amp);
      ctx.lineTo(i, (1 + max) * amp);
    }
    ctx.stroke();
  }, [buffer, zoomScale, speed]); 

  return (
    <canvas 
      ref={canvasRef} 
      className="absolute top-0 h-full opacity-60 pointer-events-none" 
      style={{ left: `-${trimStart * zoomScale}px` }} 
    />
  );
};

const NUM_ROWS = 5; 
const ROW_HEIGHT = 112; 

function App() {
  const [tracks, setTracks] = useState([]);
  const [selectedTrackId, setSelectedTrackId] = useState(null);
  const [copiedTrack, setCopiedTrack] = useState(null); 
  const [isPlaying, setIsPlaying] = useState(false);
  const [timelineTime, setTimelineTime] = useState(0);
  const [zoomScale, setZoomScale] = useState(20);
  const [masterVolume, setMasterVolume] = useState(0.5); 
  const [isProcessingAI, setIsProcessingAI] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  
  const [magnetEnabled, setMagnetEnabled] = useState(true);
  const [isDraggingOverTarget, setIsDraggingOverTarget] = useState(false);
  
  // MODAL DE PROJETOS
  const [showProjectsModal, setShowProjectsModal] = useState(false);
  const [savedProjects, setSavedProjects] = useState([]);
  const [isLoadingProject, setIsLoadingProject] = useState(false);
  const [currentProjectName, setCurrentProjectName] = useState("Meu Novo Remix");

  const historyRef = useRef([[]]); 
  const historyIndexRef = useRef(0); 
  const [, setHistoryTrigger] = useState(0); 
  const liveTracksRef = useRef([]); 
  const preDragTracksRef = useRef(null); 
  
  const timelineTimeRef = useRef(0);
  useEffect(() => { timelineTimeRef.current = timelineTime; }, [timelineTime]);

  const updateTracks = (newTracks) => {
    liveTracksRef.current = newTracks;
    setTracks(newTracks);
  };

  const pushToHistory = (newTracks) => {
    const newHistory = historyRef.current.slice(0, historyIndexRef.current + 1);
    newHistory.push(newTracks);
    historyRef.current = newHistory;
    historyIndexRef.current = newHistory.length - 1;
    setHistoryTrigger(Date.now());
  };

  const handleUndo = () => {
    if (historyIndexRef.current > 0) {
      historyIndexRef.current -= 1;
      updateTracks(historyRef.current[historyIndexRef.current]);
      setHistoryTrigger(Date.now());
      setSelectedTrackId(null);
      stopAudioSilently();
    }
  };

  const handleRedo = () => {
    if (historyIndexRef.current < historyRef.current.length - 1) {
      historyIndexRef.current += 1;
      updateTracks(historyRef.current[historyIndexRef.current]);
      setHistoryTrigger(Date.now());
      setSelectedTrackId(null);
      stopAudioSilently();
    }
  };

  // =========================================================
  // SISTEMA DE ATALHOS DE TECLADO (Copiar, Colar, Recortar, Apagar)
  // =========================================================
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Se tiver digitando um nome de projeto ou numero, ignora os atalhos
      if (e.target.tagName === 'INPUT') return;
      
      // PLAY / PAUSE
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayGlobal();
      }

      // APAGAR (DELETE / BACKSPACE)
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteTrack();
      }

      if (e.ctrlKey || e.metaKey) {
        if (e.key.toLowerCase() === 'z') {
          e.preventDefault();
          if (e.shiftKey) handleRedo(); else handleUndo(); 
        } 
        else if (e.key.toLowerCase() === 'y') {
          e.preventDefault();
          handleRedo(); 
        }
        else if (e.key.toLowerCase() === 'c') {
          e.preventDefault();
          handleCopy();
        }
        else if (e.key.toLowerCase() === 'v') {
          e.preventDefault();
          handlePaste();
        }
        else if (e.key.toLowerCase() === 'x') {
          e.preventDefault();
          handleCutToClipboard();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPlaying, selectedTrackId, copiedTrack]); // Importante passar as dependências pra pegar a faixa certa

  const audioContext = useRef(null);
  const sourceNodes = useRef({}); 
  const masterGainNodeRef = useRef(null);
  const startTime = useRef(0);
  const pausedAt = useRef(0);
  const requestRef = useRef();
  
  const timelineContainerRef = useRef(null); 
  const innerTimelineRef = useRef(null); 
  
  const isDraggingTimeline = useRef(false);
  const draggingClipRef = useRef(null);
  const startDragMouseX = useRef(0);
  const startDragClipOffset = useRef(0);
  const resizingClipRef = useRef(null);
  const resizingEdgeRef = useRef(null); 
  const startResizeTrackRef = useRef(null);

  useEffect(() => {
    const container = timelineContainerRef.current;
    if (!container) return;
    const handleWheel = (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault(); 
        const zoomFactor = e.deltaY > 0 ? 0.8 : 1.2; 
        setZoomScale(prev => Math.max(5, Math.min(prev * zoomFactor, 150))); 
      } 
      else if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        container.scrollLeft += e.deltaY;
      }
    };
    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, []);

  useEffect(() => {
    if (masterGainNodeRef.current && audioContext.current) {
      masterGainNodeRef.current.gain.setTargetAtTime(masterVolume, audioContext.current.currentTime, 0.05);
    }
  }, [masterVolume]);

  const playFromTime = (time) => {
    if (!audioContext.current) audioContext.current = new window.AudioContext();
    const masterGain = audioContext.current.createGain();
    masterGain.gain.value = masterVolume;
    masterGain.connect(audioContext.current.destination);
    masterGainNodeRef.current = masterGain;

    liveTracksRef.current.forEach(track => {
      const trackEnd = track.offset + track.duration;
      if (time < trackEnd) {
        const source = audioContext.current.createBufferSource();
        source.buffer = track.buffer;

        const trackSpeed = track.speed || 1;
        source.playbackRate.value = trackSpeed;

        const filter = audioContext.current.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 24000; 
        
        const trackGain = audioContext.current.createGain();
        
        source.connect(filter);
        filter.connect(trackGain);
        trackGain.connect(masterGain);

        const now = audioContext.current.currentTime;
        const absoluteTrackStart = time >= track.offset ? now - (time - track.offset) : now + (track.offset - time);
        const absoluteTrackEnd = absoluteTrackStart + track.duration;
        const playHeadInTrack = time >= track.offset ? time - track.offset : 0;
        
        const fadeIn = track.fadeIn || 0;
        const fadeOut = track.fadeOut || 0;
        const trackVol = track.volume !== undefined ? track.volume : 1;
        const inaudibleVol = 0.001; 
        const targetVol = Math.max(trackVol, inaudibleVol);

        trackGain.gain.value = inaudibleVol; 

        if (fadeIn > 0 && playHeadInTrack < fadeIn) {
            const progress = playHeadInTrack / fadeIn;
            const currentVol = inaudibleVol * Math.pow(targetVol / inaudibleVol, progress);
            trackGain.gain.setValueAtTime(currentVol, now);
            trackGain.gain.exponentialRampToValueAtTime(targetVol, absoluteTrackStart + fadeIn);
        } else {
            trackGain.gain.setValueAtTime(targetVol, Math.max(now, absoluteTrackStart));
        }

        if (fadeOut > 0) {
            if (playHeadInTrack < track.duration - fadeOut) {
                if (track.djFadeOut) {
                   trackGain.gain.setValueAtTime(targetVol, absoluteTrackEnd - fadeOut);
                   trackGain.gain.exponentialRampToValueAtTime(targetVol * 0.2, absoluteTrackEnd); 
                   filter.frequency.setValueAtTime(24000, absoluteTrackEnd - fadeOut);
                   filter.frequency.exponentialRampToValueAtTime(150, absoluteTrackEnd); 
                } else {
                   trackGain.gain.setValueAtTime(targetVol, absoluteTrackEnd - fadeOut);
                   trackGain.gain.exponentialRampToValueAtTime(inaudibleVol, absoluteTrackEnd);
                }
            } else if (playHeadInTrack < track.duration) {
                const fadeProgress = (playHeadInTrack - (track.duration - fadeOut)) / fadeOut;
                if (track.djFadeOut) {
                   const currentVol = targetVol * Math.pow((targetVol * 0.2) / targetVol, fadeProgress);
                   trackGain.gain.setValueAtTime(currentVol, now);
                   trackGain.gain.exponentialRampToValueAtTime(targetVol * 0.2, absoluteTrackEnd);
                   const currentFreq = 24000 * Math.pow(150 / 24000, fadeProgress);
                   filter.frequency.setValueAtTime(currentFreq, now);
                   filter.frequency.exponentialRampToValueAtTime(150, absoluteTrackEnd);
                } else {
                   const currentVol = targetVol * Math.pow(inaudibleVol / targetVol, fadeProgress);
                   trackGain.gain.cancelScheduledValues(now); 
                   trackGain.gain.setValueAtTime(currentVol, now);
                   trackGain.gain.exponentialRampToValueAtTime(inaudibleVol, absoluteTrackEnd);
                }
            }
        }

        if (time >= track.offset) {
          const startInsideBuffer = (track.trimStart + playHeadInTrack) * trackSpeed;
          const playDuration = track.duration - playHeadInTrack;
          source.start(0, startInsideBuffer, playDuration);
        } else {
          const delay = track.offset - time;
          source.start(now + delay, track.trimStart * trackSpeed, track.duration);
        }
        sourceNodes.current[track.id] = source;
      }
    });
  };

  const togglePlayGlobal = async () => {
    if (liveTracksRef.current.length === 0) return alert("Adicione um áudio primeiro!");
    if (!audioContext.current) audioContext.current = new window.AudioContext();
    if (audioContext.current.state === 'suspended') await audioContext.current.resume();

    if (isPlaying) {
      stopAudioSilently();
    } else {
      const maxDur = Math.max(...liveTracksRef.current.map(t => t.offset + t.duration), 0);
      if (pausedAt.current > maxDur) {
          pausedAt.current = maxDur;
          setTimelineTime(maxDur);
      }
      playFromTime(pausedAt.current);
      startTime.current = audioContext.current.currentTime - pausedAt.current;
      setIsPlaying(true);
    }
  };

  const stopAudioSilently = () => {
    Object.values(sourceNodes.current).forEach(s => { try { s.stop(); s.disconnect(); } catch(e){} });
    sourceNodes.current = {}; 
    if (isPlaying) {
      pausedAt.current = audioContext.current?.currentTime - startTime.current;
      setIsPlaying(false);
    }
  };

  const updateProgress = () => {
    if (isPlaying && audioContext.current && !isDraggingTimeline.current && !draggingClipRef.current && !resizingClipRef.current) {
      setTimelineTime(audioContext.current.currentTime - startTime.current);
    }
    requestRef.current = requestAnimationFrame(updateProgress);
  };

  useEffect(() => {
    requestRef.current = requestAnimationFrame(updateProgress);
    return () => cancelAnimationFrame(requestRef.current);
  }, [isPlaying]);

  const handleTrackFeatureChange = (id, prop, value, ratio = 1) => {
    const updated = liveTracksRef.current.map(t => {
      if (t.id === id) {
        if (prop === 'speed') {
          return { ...t, speed: value, duration: t.duration * ratio, trimStart: t.trimStart * ratio };
        }
        return { ...t, [prop]: value };
      }
      return t;
    });
    updateTracks(updated);
  };

  const handleTrackFeatureCommit = () => {
    pushToHistory(liveTracksRef.current);
    if (isPlaying) {
       stopAudioSilently();
       playFromTime(timelineTime);
       startTime.current = audioContext.current.currentTime - timelineTime;
       setIsPlaying(true);
    }
  };

  // TESOURA
  const handleCutTrack = () => {
    if (!selectedTrackId) return alert("Selecione uma faixa para cortar!");
    const track = liveTracksRef.current.find(t => t.id === selectedTrackId);
    if (timelineTime <= track.offset || timelineTime >= track.offset + track.duration) return alert("A agulha precisa estar em cima do clipe para cortar!");

    const cutPointRelative = timelineTime - track.offset;
    const trackSpeed = track.speed || 1;

    const trackLeft = { ...track, duration: cutPointRelative };
    const trackRight = { 
      ...track, 
      id: Date.now() + Math.random(), 
      offset: timelineTime, 
      trimStart: track.trimStart + (cutPointRelative * trackSpeed), 
      duration: track.duration - cutPointRelative 
    };

    const finalTracks = [...liveTracksRef.current.filter(t => t.id !== track.id), trackLeft, trackRight];
    updateTracks(finalTracks);
    pushToHistory(finalTracks); 
    setSelectedTrackId(trackRight.id); 
    stopAudioSilently(); 
  };

  // =========================================================
  // CLIPBOARD (Copiar, Colar, Recortar Faixas)
  // =========================================================
  const handleCopy = () => {
    if (!selectedTrackId) return;
    const trackToCopy = liveTracksRef.current.find(t => t.id === selectedTrackId);
    setCopiedTrack(trackToCopy);
  };

  const handlePaste = () => {
    // Usamos a Ref pra garantir que colamos na posição atual da agulha
    if (!copiedTrack) return;
    const newTrack = { 
      ...copiedTrack, 
      id: Date.now() + Math.random(), 
      offset: timelineTimeRef.current, 
      row: Math.min(copiedTrack.row + 1, NUM_ROWS - 1) 
    };
    const finalTracks = [...liveTracksRef.current, newTrack];
    updateTracks(finalTracks);
    pushToHistory(finalTracks); 
    setSelectedTrackId(newTrack.id);
  };

  const handleCutToClipboard = () => {
    if (!selectedTrackId) return;
    handleCopy();
    handleDeleteTrack();
  };

  const handleDeleteTrack = () => {
    // Pegamos direto da ref para não depender de estado desatualizado no event listener do teclado
    const currentSelectedId = selectedTrackId || liveTracksRef.current.find(t => t.id === selectedTrackId)?.id;
    if (!currentSelectedId) return;
    
    stopAudioSilently();
    const finalTracks = liveTracksRef.current.filter(t => t.id !== currentSelectedId);
    updateTracks(finalTracks);
    pushToHistory(finalTracks); 
    setSelectedTrackId(null);
  };

  // =========================================================
  // IA E PROCESSAMENTO
  // =========================================================
  const handleAIVocalRemove = async () => {
    if (!selectedTrackId) return alert("Selecione uma faixa para processar!");
    const track = liveTracksRef.current.find(t => t.id === selectedTrackId);
    
    if (track.buffer.numberOfChannels !== 2) return alert("Essa música é Mono. O separador só funciona em músicas Stereo originais!");

    setIsProcessingAI(true);
    stopAudioSilently();

    try {
      const offlineCtx = new window.OfflineAudioContext(2, track.buffer.length, track.buffer.sampleRate);
      const source = offlineCtx.createBufferSource();
      source.buffer = track.buffer;

      const lowPass = offlineCtx.createBiquadFilter();
      lowPass.type = 'lowpass';
      lowPass.frequency.value = 250;
      
      const highPass = offlineCtx.createBiquadFilter();
      highPass.type = 'highpass';
      highPass.frequency.value = 250;

      const splitter = offlineCtx.createChannelSplitter(2);
      const merger = offlineCtx.createChannelMerger(2);
      const invertGain = offlineCtx.createGain();
      invertGain.gain.value = -1; 

      source.connect(lowPass);
      lowPass.connect(offlineCtx.destination);
      source.connect(highPass);
      highPass.connect(splitter);
      splitter.connect(merger, 0, 0); 
      splitter.connect(merger, 0, 1); 
      splitter.connect(invertGain, 1); 
      invertGain.connect(merger, 0, 0); 
      invertGain.connect(merger, 0, 1); 
      merger.connect(offlineCtx.destination); 

      source.start(0);
      const instBuffer = await offlineCtx.startRendering();
      
      // Converte o buffer da IA em Blob para poder ser salvo no Banco de Dados depois
      const instWavBlob = audioBufferToWav(instBuffer);

      const instrumentalTrack = {
        ...track,
        id: Date.now() + Math.random(),
        name: `[Inst. Avançado] ${track.name}`,
        buffer: instBuffer,
        fileBlob: instWavBlob, // O blob novo!
        row: Math.min(track.row + 1, NUM_ROWS - 1)
      };

      const finalTracks = [...liveTracksRef.current, instrumentalTrack];
      updateTracks(finalTracks);
      pushToHistory(finalTracks);
      setSelectedTrackId(instrumentalTrack.id);
    } catch (err) {
      alert("Erro ao processar o instrumental.");
    } finally {
      setIsProcessingAI(false);
    }
  };

  const handleExportMix = async () => {
    if (liveTracksRef.current.length === 0) return alert("Sua timeline está vazia!");
    
    setIsExporting(true);
    stopAudioSilently();

    try {
      const maxDur = Math.max(...liveTracksRef.current.map(t => t.offset + t.duration));
      const sampleRate = audioContext.current ? audioContext.current.sampleRate : 44100;
      const offlineCtx = new window.OfflineAudioContext(2, sampleRate * maxDur, sampleRate);
      
      const masterGain = offlineCtx.createGain();
      masterGain.gain.value = masterVolume;
      masterGain.connect(offlineCtx.destination);

      liveTracksRef.current.forEach(track => {
        const source = offlineCtx.createBufferSource();
        source.buffer = track.buffer;

        const trackSpeed = track.speed || 1;
        source.playbackRate.value = trackSpeed;

        const filter = offlineCtx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 24000;

        const trackGain = offlineCtx.createGain();
        source.connect(filter);
        filter.connect(trackGain);
        trackGain.connect(masterGain);

        const absStart = track.offset;
        const absEnd = track.offset + track.duration;
        const fadeIn = track.fadeIn || 0;
        const fadeOut = track.fadeOut || 0;
        const trackVol = track.volume !== undefined ? track.volume : 1;
        const inaudibleVol = 0.001; 
        const targetVol = Math.max(trackVol, inaudibleVol);

        trackGain.gain.value = inaudibleVol; 
        trackGain.gain.setValueAtTime(inaudibleVol, absStart);

        if (fadeIn > 0) trackGain.gain.exponentialRampToValueAtTime(targetVol, absStart + fadeIn);
        else trackGain.gain.setValueAtTime(targetVol, absStart);

        if (fadeOut > 0) {
            if (track.djFadeOut) {
                trackGain.gain.setValueAtTime(targetVol, absEnd - fadeOut);
                trackGain.gain.exponentialRampToValueAtTime(targetVol * 0.2, absEnd);
                filter.frequency.setValueAtTime(24000, absEnd - fadeOut);
                filter.frequency.exponentialRampToValueAtTime(150, absEnd);
            } else {
                trackGain.gain.setValueAtTime(targetVol, absEnd - fadeOut);
                trackGain.gain.exponentialRampToValueAtTime(inaudibleVol, absEnd);
            }
        }

        source.start(absStart, track.trimStart * trackSpeed, track.duration);
      });

      const renderedBuffer = await offlineCtx.startRendering();
      const wavBlob = audioBufferToWav(renderedBuffer);
      const url = URL.createObjectURL(wavBlob);
      
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = url;
      a.download = `MinhaMix_AudioMixLab.wav`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      
    } catch (error) {
      alert("Erro ao exportar o áudio.");
    } finally {
      setIsExporting(false);
    }
  };

  const processAudioFiles = async (files) => {
    const audioFiles = files.filter(file => file.type.startsWith('audio/') || file.name.endsWith('.mp3') || file.name.endsWith('.wav'));
    if (audioFiles.length === 0) return;
    if (!audioContext.current) audioContext.current = new window.AudioContext();

    let startingRow = 0;
    if (liveTracksRef.current.length > 0) startingRow = Math.max(...liveTracksRef.current.map(t => t.row)) + 1;

    const processedTracks = [];
    document.body.style.cursor = 'wait';

    for (const file of audioFiles) {
      const arrayBuffer = await file.arrayBuffer();
      const decodedBuffer = await audioContext.current.decodeAudioData(arrayBuffer);
      const detectedBpm = await detectBPM(decodedBuffer);
      
      const newTrack = { 
        id: Date.now() + Math.random(), 
        row: Math.min(startingRow, NUM_ROWS - 1), 
        name: file.name, 
        buffer: decodedBuffer, 
        fileBlob: file, // SALVAMOS O ARQUIVO BRUTO PARA O BANCO DE DADOS
        offset: timelineTimeRef.current, 
        trimStart: 0, 
        duration: decodedBuffer.duration, 
        volume: 1, 
        fadeIn: 0, 
        fadeOut: 0, 
        djFadeOut: false, 
        speed: 1,
        originalBpm: detectedBpm 
      };
      processedTracks.push(newTrack);
      startingRow++; 
    }
    
    const finalTracks = [...liveTracksRef.current, ...processedTracks];
    updateTracks(finalTracks);
    pushToHistory(finalTracks); 
    document.body.style.cursor = 'default';
  };

  // =========================================================
  // SALVAR E CARREGAR PROJETOS (IndexedDB)
  // =========================================================
  const openProjectsMenu = async () => {
    stopAudioSilently();
    setIsLoadingProject(true);
    setShowProjectsModal(true);
    try {
      const dbProjects = await loadProjectsFromDB();
      setSavedProjects(dbProjects.reverse()); // Mais recentes primeiro
    } catch (e) {
      console.error(e);
    }
    setIsLoadingProject(false);
  };

  const handleSaveProject = async () => {
    if (liveTracksRef.current.length === 0) return alert("Adicione algo na timeline para salvar!");
    
    setIsLoadingProject(true);
    try {
      // Removemos o buffer decodificado da memória (pois não pode ser salvo) 
      // e mantemos apenas o fileBlob e as configurações!
      const tracksToSave = liveTracksRef.current.map(t => ({ ...t, buffer: null }));
      
      const project = {
        id: Date.now().toString(),
        name: currentProjectName || "Projeto Sem Nome",
        date: new Date().toLocaleString(),
        tracks: tracksToSave
      };
      
      await saveProjectToDB(project);
      
      // Atualiza a lista na tela
      const dbProjects = await loadProjectsFromDB();
      setSavedProjects(dbProjects.reverse());
      alert("Projeto salvo com sucesso!");
      
    } catch (e) {
      console.error(e);
      alert("Erro ao salvar projeto.");
    }
    setIsLoadingProject(false);
  };

  const handleLoadProject = async (project) => {
    setIsLoadingProject(true);
    if (!audioContext.current) audioContext.current = new window.AudioContext();
    
    try {
      const loadedTracks = [];
      // Vamos recriar os Buffers a partir dos Blobs salvos no DB
      for (const trackData of project.tracks) {
        if (trackData.fileBlob) {
          const arrayBuffer = await trackData.fileBlob.arrayBuffer();
          const decodedBuffer = await audioContext.current.decodeAudioData(arrayBuffer);
          loadedTracks.push({ ...trackData, buffer: decodedBuffer });
        }
      }
      
      updateTracks(loadedTracks);
      historyRef.current = [loadedTracks];
      historyIndexRef.current = 0;
      setTimelineTime(0);
      setShowProjectsModal(false);
      setCurrentProjectName(project.name);
      
    } catch (e) {
      console.error(e);
      alert("Erro ao carregar o projeto. O arquivo de áudio pode estar corrompido.");
    }
    setIsLoadingProject(false);
  };

  const handleDeleteProject = async (id) => {
    if(!window.confirm("Tem certeza que deseja apagar este projeto?")) return;
    await deleteProjectFromDB(id);
    const dbProjects = await loadProjectsFromDB();
    setSavedProjects(dbProjects.reverse());
  };

  // EVENTOS MOUSE
  const handleDragOver = (e) => { e.preventDefault(); setIsDraggingOverTarget(true); };
  const handleDragLeave = (e) => { e.preventDefault(); setIsDraggingOverTarget(false); };
  const handleDrop = (e) => {
    e.preventDefault();
    setIsDraggingOverTarget(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      processAudioFiles(Array.from(e.dataTransfer.files));
    }
  };

  const handleTimelinePointerDown = (e) => {
    if (e.target.closest('.audio-clip') || liveTracksRef.current.length === 0) return; 
    isDraggingTimeline.current = true;
    setSelectedTrackId(null); 
    stopAudioSilently();
    const x = e.clientX - innerTimelineRef.current.getBoundingClientRect().left;
    const newTime = Math.max(0, x / zoomScale);
    pausedAt.current = newTime;
    setTimelineTime(newTime);
  };

  const handleClipPointerDown = (e, track) => {
    e.stopPropagation();
    setSelectedTrackId(track.id);
    draggingClipRef.current = track.id;
    startDragMouseX.current = e.clientX;
    startDragClipOffset.current = track.offset;
    preDragTracksRef.current = liveTracksRef.current; 
    stopAudioSilently(); 
  };

  const handleResizePointerDown = (e, track, edge) => {
    e.stopPropagation();
    setSelectedTrackId(track.id);
    resizingClipRef.current = track.id;
    resizingEdgeRef.current = edge;
    startDragMouseX.current = e.clientX;
    startResizeTrackRef.current = { ...track };
    preDragTracksRef.current = liveTracksRef.current; 
    stopAudioSilently();
  };

  useEffect(() => {
    const handleWindowMouseMove = (e) => {
      if (isDraggingTimeline.current && innerTimelineRef.current) {
        const x = e.clientX - innerTimelineRef.current.getBoundingClientRect().left;
        const newTime = Math.max(0, x / zoomScale);
        pausedAt.current = newTime;
        setTimelineTime(newTime);
      }
      
      if (draggingClipRef.current && innerTimelineRef.current) {
        const deltaX = e.clientX - startDragMouseX.current;
        let newOffset = startDragClipOffset.current + (deltaX / zoomScale);
        
        const origTrack = preDragTracksRef.current.find(t => t.id === draggingClipRef.current);
        
        if (magnetEnabled) {
            const snapThreshold = 15 / zoomScale; 
            let snapPoints = [0, timelineTimeRef.current]; 
            
            liveTracksRef.current.forEach(t => {
                if (t.id !== origTrack.id) {
                    snapPoints.push(t.offset); 
                    snapPoints.push(t.offset + t.duration); 
                }
            });

            let bestOffset = newOffset;
            let minDiff = snapThreshold;

            snapPoints.forEach(pt => {
                if (Math.abs(newOffset - pt) < minDiff) {
                    minDiff = Math.abs(newOffset - pt);
                    bestOffset = pt;
                }
                if (Math.abs((newOffset + origTrack.duration) - pt) < minDiff) {
                    minDiff = Math.abs((newOffset + origTrack.duration) - pt);
                    bestOffset = pt - origTrack.duration;
                }
            });
            newOffset = bestOffset;
        }

        if (newOffset < 0) newOffset = 0; 
        const rect = innerTimelineRef.current.getBoundingClientRect();
        const y = e.clientY - rect.top;
        let newRow = Math.floor(y / ROW_HEIGHT);
        newRow = Math.max(0, Math.min(newRow, NUM_ROWS - 1)); 
        const updated = liveTracksRef.current.map(t => t.id === draggingClipRef.current ? { ...t, offset: newOffset, row: newRow } : t);
        updateTracks(updated);
      }

      if (resizingClipRef.current && innerTimelineRef.current) {
        const deltaX = e.clientX - startDragMouseX.current;
        const deltaSeconds = deltaX / zoomScale;
        const track = startResizeTrackRef.current;
        const trackSpeed = track.speed || 1;
        
        let newTrimStart = track.trimStart; 
        let newOffset = track.offset; 
        let newDuration = track.duration;

        if (resizingEdgeRef.current === 'right') {
          newDuration = track.duration + deltaSeconds;
          if (newDuration < 0.1) newDuration = 0.1; 
          const maxAllowedDuration = (track.buffer.duration - track.trimStart) / trackSpeed;
          if (newDuration > maxAllowedDuration) newDuration = maxAllowedDuration; 

        } else if (resizingEdgeRef.current === 'left') {
          let clampedDelta = deltaSeconds;
          if (clampedDelta < -(track.trimStart / trackSpeed)) clampedDelta = -(track.trimStart / trackSpeed); 
          if (track.duration - clampedDelta < 0.1) clampedDelta = track.duration - 0.1; 
          
          newTrimStart = track.trimStart + (clampedDelta * trackSpeed);
          newOffset = track.offset + clampedDelta;
          newDuration = track.duration - clampedDelta;
        }
        const updated = liveTracksRef.current.map(t => t.id === resizingClipRef.current ? { ...t, trimStart: newTrimStart, offset: newOffset, duration: newDuration } : t);
        updateTracks(updated);
      }
    };

    const handleWindowMouseUp = () => {
      isDraggingTimeline.current = false;
      if (draggingClipRef.current || resizingClipRef.current) {
        if (JSON.stringify(preDragTracksRef.current) !== JSON.stringify(liveTracksRef.current)) {
          pushToHistory(liveTracksRef.current); 
        }
        draggingClipRef.current = null;
        resizingClipRef.current = null;
        resizingEdgeRef.current = null;
      }
    };

    window.addEventListener('pointermove', handleWindowMouseMove);
    window.addEventListener('pointerup', handleWindowMouseUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowMouseMove);
      window.removeEventListener('pointerup', handleWindowMouseUp);
    };
  }, [zoomScale, magnetEnabled]); 

  const maxContentDuration = tracks.length > 0 ? Math.max(...tracks.map(t => t.offset + t.duration)) : 0;
  const totalTimelineDuration = Math.max(60, maxContentDuration + 10); 

  const canUndo = historyIndexRef.current > 0;
  const canRedo = historyIndexRef.current < historyRef.current.length - 1;
  const selectedTrack = liveTracksRef.current.find(t => t.id === selectedTrackId);

  return (
    <div 
      className="min-h-screen w-full flex flex-col bg-zinc-950 text-white p-6 font-sans selection:bg-purple-500/30 select-none overflow-hidden relative"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      
      {/* TELA DE LOADING OU DRAG & DROP */}
      {isDraggingOverTarget && (
        <div className="absolute inset-0 z-[999] bg-zinc-950/80 backdrop-blur-sm border-4 border-dashed border-fuchsia-500 rounded-3xl m-4 flex flex-col items-center justify-center pointer-events-none">
          <div className="text-6xl mb-4">📥</div>
          <h2 className="text-4xl font-black text-fuchsia-400 uppercase tracking-widest">Solte seus áudios aqui!</h2>
          <p className="text-zinc-400 mt-2">Serão inseridos a partir da posição da agulha.</p>
        </div>
      )}

      {/* MODAL DE PROJETOS (SALVAR/CARREGAR) */}
      {showProjectsModal && (
        <div className="absolute inset-0 z-[1000] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl w-full max-w-2xl p-6 shadow-2xl flex flex-col max-h-[80vh]">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-2xl font-black text-white">📂 Gerenciador de Projetos</h2>
              <button onClick={() => setShowProjectsModal(false)} className="text-zinc-500 hover:text-white font-black text-xl px-2">X</button>
            </div>

            <div className="flex gap-2 mb-8">
              <input 
                type="text" 
                value={currentProjectName}
                onChange={(e) => setCurrentProjectName(e.target.value)}
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-fuchsia-500 transition-colors"
                placeholder="Nome do Projeto..."
              />
              <button 
                onClick={handleSaveProject} 
                disabled={isLoadingProject}
                className="bg-fuchsia-600 hover:bg-fuchsia-500 text-white font-black px-6 py-3 rounded-lg transition-colors active:scale-95 disabled:opacity-50"
              >
                {isLoadingProject ? 'Salvando...' : '💾 SALVAR ATUAL'}
              </button>
            </div>

            <h3 className="text-sm font-bold text-zinc-500 uppercase tracking-widest mb-4">Projetos Salvos Neste Navegador</h3>
            
            <div className="flex-1 overflow-y-auto custom-scrollbar flex flex-col gap-3 pr-2">
              {savedProjects.length === 0 ? (
                <div className="text-center text-zinc-600 py-10 font-bold">Nenhum projeto salvo ainda.</div>
              ) : (
                savedProjects.map(proj => (
                  <div key={proj.id} className="bg-zinc-950/50 border border-zinc-800 rounded-xl p-4 flex justify-between items-center hover:border-zinc-600 transition-colors">
                    <div>
                      <h4 className="text-lg font-bold text-zinc-200">{proj.name}</h4>
                      <p className="text-xs text-zinc-500 mt-1">{proj.tracks.length} Faixa(s) • Salvo em: {proj.date}</p>
                    </div>
                    <div className="flex gap-2">
                      <button onClick={() => handleLoadProject(proj)} disabled={isLoadingProject} className="bg-zinc-800 hover:bg-indigo-600 text-white px-4 py-2 rounded-lg font-bold transition-colors">Abrir</button>
                      <button onClick={() => handleDeleteProject(proj.id)} className="bg-zinc-800 hover:bg-red-900/50 text-red-400 px-4 py-2 rounded-lg font-bold transition-colors">Apagar</button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <style>{`
        .custom-scrollbar { overflow-x: auto !important; overflow-y: auto !important; }
        .custom-scrollbar::-webkit-scrollbar { height: 16px; width: 16px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: #09090b; border-radius: 8px; border: 1px solid #27272a; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #581c87; border-radius: 8px; border: 3px solid #09090b; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #7e22ce; }
        input[type=number]::-webkit-inner-spin-button, input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
        input[type=number] { -moz-appearance: textfield; }
      `}</style>

      <header className="mb-4 flex flex-wrap justify-between items-center bg-zinc-900 p-4 rounded-2xl border border-zinc-800 shadow-xl gap-4 relative z-10">
        <div>
          <h1 className="text-3xl font-black text-transparent bg-clip-text bg-gradient-to-r from-purple-500 to-fuchsia-400 uppercase tracking-tighter cursor-pointer" onClick={openProjectsMenu}>
            Audio Mix Lab
          </h1>
        </div>
        
        <div className="flex gap-2 items-center flex-wrap">
          
          {/* BOTÃO DE PROJETOS */}
          <button 
            onClick={openProjectsMenu} 
            className="font-bold py-2 px-4 rounded-xl transition-all border bg-zinc-950 border-zinc-800 hover:border-fuchsia-500/50 text-fuchsia-400 mr-2"
          >
            📂 PROJETOS
          </button>

          <div className="flex bg-zinc-950/50 rounded-xl border border-zinc-800 overflow-hidden mr-1">
            <button onClick={handleUndo} disabled={!canUndo} className={`px-4 py-2 font-black transition-all ${canUndo ? 'text-purple-400 hover:bg-zinc-800 active:scale-95' : 'text-zinc-600 cursor-not-allowed'}`} title="Desfazer (Ctrl+Z)">↩️</button>
            <div className="w-px bg-zinc-800"></div>
            <button onClick={handleRedo} disabled={!canRedo} className={`px-4 py-2 font-black transition-all ${canRedo ? 'text-purple-400 hover:bg-zinc-800 active:scale-95' : 'text-zinc-600 cursor-not-allowed'}`} title="Refazer (Ctrl+Y)">↪️</button>
          </div>

          <label className="cursor-pointer bg-zinc-800 hover:bg-zinc-700 text-purple-400 font-bold py-2 px-4 rounded-xl transition-all border border-zinc-700 flex items-center">
            + ADD ÁUDIO
            <input type="file" multiple className="hidden" accept="audio/*" onChange={(e) => { processAudioFiles(Array.from(e.target.files)); e.target.value = null; }} />
          </label>
          
          <div className="w-px h-8 bg-zinc-800 mx-1"></div>
          
          <button onClick={() => setMagnetEnabled(!magnetEnabled)} className={`font-bold py-2 px-3 rounded-xl transition-all border ${magnetEnabled ? 'bg-fuchsia-900/40 text-fuchsia-300 border-fuchsia-500' : 'bg-zinc-800 text-zinc-500 border-zinc-700 hover:bg-zinc-700'}`} title="Ativar/Desativar Ímã">
            🧲 ÍMÃ
          </button>
          
          <button onClick={handleCutTrack} className="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-bold py-2 px-4 rounded-xl transition-all border border-zinc-700" title="Cortar faixa selecionada na agulha">✂️ CORTAR</button>
          
          <button onClick={handleAIVocalRemove} disabled={isProcessingAI} className={`font-bold py-2 px-4 rounded-xl transition-all border flex items-center gap-1 ${isProcessingAI ? 'bg-zinc-800 text-zinc-500 border-zinc-700 cursor-wait' : 'bg-indigo-900/40 text-indigo-300 border-indigo-500 hover:bg-indigo-800'}`}>
            {isProcessingAI ? '⏳ PROCESSANDO...' : '🪄 SEPARAR INSTRUMENTAL'}
          </button>

          <button onClick={handleDeleteTrack} className="bg-zinc-800 hover:bg-red-900/40 text-zinc-300 hover:text-red-400 font-bold py-2 px-4 rounded-xl transition-all border border-zinc-700" title="Atalho: Delete / Backspace">🗑️ APAGAR</button>

          <div className="w-px h-8 bg-zinc-800 mx-1"></div>

          <button 
            onClick={handleExportMix} 
            disabled={isExporting}
            className={`font-black py-2 px-6 rounded-xl transition-all shadow-lg active:scale-95 flex items-center gap-2
              ${isExporting ? 'bg-emerald-900 text-emerald-500 cursor-wait' : 'bg-emerald-500 hover:bg-emerald-400 text-emerald-950 shadow-emerald-500/20'}`}
          >
            {isExporting ? '⏳ RENDERIZANDO...' : '💾 EXPORTAR'}
          </button>

          <div className="w-px h-8 bg-zinc-800 mx-1"></div>

          <div className="flex items-center gap-2 bg-zinc-950/50 px-3 py-1.5 rounded-xl border border-zinc-800 text-purple-400" title="Volume Master">
            <span>🔊</span>
            <input type="range" min="0" max="1" step="0.05" value={masterVolume} onChange={(e) => setMasterVolume(Number(e.target.value))} className="w-20 accent-purple-500 cursor-pointer" />
          </div>

          <button onClick={togglePlayGlobal} className={`${isPlaying ? 'bg-fuchsia-600' : 'bg-purple-600'} text-white font-black py-2 px-8 rounded-xl transition-all shadow-[0_0_15px_rgba(168,85,247,0.4)] active:scale-95 ml-2`} title="Atalho: Espaço">
            {isPlaying ? 'PAUSE' : 'PLAY'}
          </button>
        </div>
      </header>
      
      <div className={`mb-4 transition-all duration-300 overflow-hidden ${selectedTrack ? 'h-16 opacity-100' : 'h-0 opacity-0'} flex items-center justify-start gap-4 bg-zinc-900 px-6 rounded-xl border border-zinc-800 relative z-10`}>
        {selectedTrack && (
          <>
            <span className="text-xs font-black text-purple-400 tracking-widest uppercase shrink-0">Ajustes</span>
            
            <div className="flex items-center gap-2">
              <span className="text-xs text-zinc-400">Fade In:</span>
              <input type="range" min="0" max="10" step="0.1" value={selectedTrack.fadeIn || 0} onChange={(e) => handleTrackFeatureChange(selectedTrack.id, 'fadeIn', Number(e.target.value))} onPointerUp={handleTrackFeatureCommit} className="w-16 accent-fuchsia-400 cursor-pointer" />
              <div className="flex items-center bg-zinc-950 border border-zinc-700 rounded px-1">
                <SmartInput min={0} max={60} step={0.1} value={Number((selectedTrack.fadeIn || 0).toFixed(2))} onValueChange={(val) => handleTrackFeatureChange(selectedTrack.id, 'fadeIn', val)} onCommit={handleTrackFeatureCommit} className="w-10 bg-transparent text-xs text-center text-white outline-none select-text" />
                <span className="text-[10px] text-zinc-500">s</span>
              </div>
            </div>

            <div className="flex items-center gap-2 relative">
              <span className="text-xs text-zinc-400">Fade Out:</span>
              <input type="range" min="0" max="10" step="0.1" value={selectedTrack.fadeOut || 0} onChange={(e) => handleTrackFeatureChange(selectedTrack.id, 'fadeOut', Number(e.target.value))} onPointerUp={handleTrackFeatureCommit} className="w-16 accent-fuchsia-400 cursor-pointer" />
              <div className="flex items-center bg-zinc-950 border border-zinc-700 rounded px-1">
                <SmartInput min={0} max={60} step={0.1} value={Number((selectedTrack.fadeOut || 0).toFixed(2))} onValueChange={(val) => handleTrackFeatureChange(selectedTrack.id, 'fadeOut', val)} onCommit={handleTrackFeatureCommit} className="w-10 bg-transparent text-xs text-center text-white outline-none select-text" />
                <span className="text-[10px] text-zinc-500">s</span>
              </div>
              
              <label className="flex items-center gap-1 cursor-pointer ml-2 bg-zinc-950/50 px-2 py-1 rounded border border-zinc-800 hover:border-fuchsia-500/50 transition-colors" title="Abaixa as vozes e deixa o Grave na transição">
                <input type="checkbox" checked={selectedTrack.djFadeOut || false} onChange={(e) => { handleTrackFeatureChange(selectedTrack.id, 'djFadeOut', e.target.checked); handleTrackFeatureCommit(); }} className="accent-fuchsia-500" />
                <span className="text-[9px] text-fuchsia-400 font-black uppercase mt-0.5">🎛️ Filtro DJ</span>
              </label>
            </div>

            <div className="w-px h-6 bg-zinc-800 mx-1"></div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-zinc-400">Volume:</span>
              <input type="range" min="0" max="2" step="0.1" value={selectedTrack.volume !== undefined ? selectedTrack.volume : 1} onChange={(e) => handleTrackFeatureChange(selectedTrack.id, 'volume', Number(e.target.value))} onPointerUp={handleTrackFeatureCommit} className="w-16 accent-purple-400 cursor-pointer" />
              <div className="flex items-center bg-zinc-950 border border-zinc-700 rounded px-1">
                <SmartInput min={0} max={500} step={1} value={Math.round((selectedTrack.volume !== undefined ? selectedTrack.volume : 1) * 100)} onValueChange={(val) => handleTrackFeatureChange(selectedTrack.id, 'volume', val / 100)} onCommit={handleTrackFeatureCommit} className="w-10 bg-transparent text-xs text-center text-white outline-none select-text" />
                <span className="text-[10px] text-zinc-500">%</span>
              </div>
            </div>
            
            <div className="w-px h-6 bg-zinc-800 mx-1"></div>
            
            <div className="flex items-center gap-2 bg-zinc-950/50 px-3 py-1 rounded-lg border border-zinc-800">
              <div className="flex flex-col shrink-0 w-16">
                <span className="text-[10px] text-zinc-400 font-bold">Speed: {(selectedTrack.speed || 1).toFixed(2)}x</span>
              </div>
              <input type="range" min="0.1" max="3" step="0.01" value={selectedTrack.speed || 1} onChange={(e) => { const newSpeed = Number(e.target.value); const oldSpeed = selectedTrack.speed || 1; handleTrackFeatureChange(selectedTrack.id, 'speed', newSpeed, oldSpeed / newSpeed); }} onPointerUp={handleTrackFeatureCommit} className="w-16 accent-indigo-400 cursor-pointer" />
              <div className="flex items-center bg-zinc-950 border border-zinc-700 rounded px-2 py-0.5 ml-2" title={!selectedTrack.originalBpm ? "BPM não detectado nesta faixa" : "Digite o BPM desejado"}>
                <span className="text-[10px] text-indigo-400 font-bold mr-1">BPM:</span>
                <SmartInput min={30} max={300} step={1} value={selectedTrack.originalBpm > 0 ? Math.round(selectedTrack.originalBpm * (selectedTrack.speed || 1)) : ""} placeholder="???" disabled={!selectedTrack.originalBpm} onValueChange={(targetBpm) => { const originalBpm = selectedTrack.originalBpm || 120; const newSpeed = targetBpm / originalBpm; const oldSpeed = selectedTrack.speed || 1; handleTrackFeatureChange(selectedTrack.id, 'speed', newSpeed, oldSpeed / newSpeed); }} onCommit={handleTrackFeatureCommit} className="w-10 bg-transparent text-xs text-center text-white outline-none select-text" />
              </div>
              <button onClick={() => { const oldSpeed = selectedTrack.speed || 1; if (oldSpeed !== 1) { handleTrackFeatureChange(selectedTrack.id, 'speed', 1, oldSpeed / 1); handleTrackFeatureCommit(); } }} className="ml-1 bg-indigo-900/40 hover:bg-indigo-800 text-indigo-300 text-[10px] font-bold px-2 py-1 rounded border border-indigo-500/50 transition-colors active:scale-95" title="Voltar ao BPM Original">↺</button>
            </div>
          </>
        )}
      </div>

      <div 
        ref={timelineContainerRef}
        onPointerDown={handleTimelinePointerDown}
        className="custom-scrollbar flex-1 bg-[#0a0a0c] border border-zinc-800 rounded-2xl p-6 relative shadow-inner cursor-crosshair z-10"
      >
        <div 
          ref={innerTimelineRef} 
          className="relative bg-[#0f0f13] rounded-lg" 
          style={{ width: `${totalTimelineDuration * zoomScale}px`, height: `${NUM_ROWS * ROW_HEIGHT}px` }}
        >
          
          {Array.from({ length: NUM_ROWS }).map((_, i) => (
            <div 
              key={i} 
              className="absolute w-full border-b border-zinc-800/50 bg-zinc-900/20"
              style={{ top: `${i * ROW_HEIGHT}px`, height: '96px', marginTop: '8px' }}
            >
              <span className="absolute left-2 top-2 text-[10px] text-zinc-600 font-bold">TRILHA {i + 1}</span>
            </div>
          ))}

          <div 
            className="absolute top-0 bottom-0 z-50 flex flex-col items-center group cursor-ew-resize touch-none" 
            style={{ left: `${timelineTime * zoomScale}px`, transform: 'translateX(-50%)' }}
            onPointerDown={(e) => {
              e.stopPropagation(); 
              if (tracks.length === 0) return;
              isDraggingTimeline.current = true;
              setSelectedTrackId(null);
              stopAudioSilently();
            }}
          >
            <div className="bg-fuchsia-500 text-white text-[10px] font-bold px-2 py-1 rounded shadow-lg mb-1 group-hover:scale-110 transition-transform">{timelineTime.toFixed(2)}s</div>
            <div className="w-[2px] h-full bg-fuchsia-400 shadow-[0_0_15px_rgba(232,121,249,1)] group-hover:bg-white group-hover:w-[3px] transition-all"></div>
            <div className="absolute top-0 bottom-0 w-10 bg-transparent"></div>
          </div>

          {tracks.map((track) => {
            const isSelected = selectedTrackId === track.id;
            
            return (
              <div 
                key={track.id} 
                onPointerDown={(e) => handleClipPointerDown(e, track)}
                className={`audio-clip absolute h-24 rounded-md transition-shadow overflow-hidden
                  ${isSelected ? 'border-2 border-fuchsia-400 shadow-[0_0_10px_rgba(232,121,249,0.5)] z-40 bg-purple-900/60' : 'border border-purple-500/40 bg-purple-900/30 hover:bg-purple-900/40 z-10'}
                `}
                style={{ 
                  left: `${track.offset * zoomScale}px`, 
                  top: `${track.row * ROW_HEIGHT + 8}px`, 
                  width: `${track.duration * zoomScale}px`,
                  cursor: isSelected ? 'grab' : 'pointer',
                  opacity: (track.volume !== undefined ? track.volume : 1) < 0.2 ? 0.6 : 1
                }}
              >
                <TrackWaveform buffer={track.buffer} trimStart={track.trimStart} zoomScale={zoomScale} speed={track.speed || 1} />
                
                {track.fadeIn > 0 && (
                  <div className="absolute left-0 top-0 bottom-0 pointer-events-none z-10" style={{ width: `${track.fadeIn * zoomScale}px`, background: 'linear-gradient(to right, rgba(0,0,0,0.8), transparent)' }}></div>
                )}
                {track.fadeOut > 0 && (
                  <div className="absolute right-0 top-0 bottom-0 pointer-events-none z-10 flex items-center justify-end pr-2" style={{ width: `${track.fadeOut * zoomScale}px`, background: 'linear-gradient(to left, rgba(0,0,0,0.8), transparent)' }}>
                    {track.djFadeOut && <span className="text-[10px] opacity-50">🎛️</span>}
                  </div>
                )}

                <div className="absolute top-0 left-0 px-2 py-1 bg-black/60 rounded-br-lg text-[9px] font-mono font-bold text-purple-200 pointer-events-none z-10 flex gap-2">
                  <span>{track.name}</span>
                  {track.originalBpm > 0 && (
                    <span className="text-fuchsia-400">
                      [{Math.round(track.originalBpm * (track.speed || 1))} BPM]
                    </span>
                  )}
                </div>

                {isSelected && (
                  <>
                    <div onPointerDown={(e) => handleResizePointerDown(e, track, 'left')} className="absolute left-0 top-0 bottom-0 w-3 bg-fuchsia-500/40 hover:bg-fuchsia-400 flex items-center justify-center cursor-ew-resize z-50 transition-colors">
                      <div className="w-[2px] h-4 bg-white/70 rounded-full"></div>
                    </div>
                    <div onPointerDown={(e) => handleResizePointerDown(e, track, 'right')} className="absolute right-0 top-0 bottom-0 w-3 bg-fuchsia-500/40 hover:bg-fuchsia-400 flex items-center justify-center cursor-ew-resize z-50 transition-colors">
                      <div className="w-[2px] h-4 bg-white/70 rounded-full"></div>
                    </div>
                  </>
                )}
              </div>
            );
          })}
          
        </div>
      </div>

    </div>
  );
}

export default App;