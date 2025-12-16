import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { 
  Play, Pause, Plus, Settings, Layers, Download, Scissors, 
  Wand2, Trash2, Undo2, Redo2, MonitorPlay, ChevronRight, ChevronLeft,
  Sun, Contrast, Droplet, Move, Maximize2, Palette, Sparkles,
  Music, Volume2, Camera, Box, Film, Tv, Zap, Brush, Grid, 
  Magnet, Key, Diamond
} from 'lucide-react';
import { 
  ProjectState, Clip, MediaType, Track, MediaAsset, 
  INITIAL_COLOR, INITIAL_TRANSFORM, INITIAL_AUDIO,
  ColorGrade, Transform3D, BlendMode, Effect, Keyframe 
} from './types';
import { WebGLRenderer } from './services/webgl-engine';
import { GoogleGenAI } from "@google/genai";

// --- UTILS ---
function interpolate(start: number, end: number, progress: number): number {
  return start + (end - start) * progress;
}

function getInterpolatedValue(clip: Clip, propertyPath: string, currentTime: number, defaultValue: number): number {
  const keyframes = clip.keyframes?.[propertyPath];
  if (!keyframes || keyframes.length === 0) return defaultValue;

  // Sort keyframes by time just in case
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  const localTime = currentTime - clip.startTime;

  // Before first keyframe
  if (localTime <= sorted[0].time) return sorted[0].value;
  // After last keyframe
  if (localTime >= sorted[sorted.length - 1].time) return sorted[sorted.length - 1].value;

  // Find range
  for (let i = 0; i < sorted.length - 1; i++) {
    const k1 = sorted[i];
    const k2 = sorted[i+1];
    if (localTime >= k1.time && localTime < k2.time) {
      const progress = (localTime - k1.time) / (k2.time - k1.time);
      return interpolate(k1.value, k2.value, progress);
    }
  }
  return defaultValue;
}

const MOCK_TRACKS: Track[] = [
  { id: 'track-1', type: 'VIDEO', isMuted: false, isLocked: false, name: 'Video 1' },
  { id: 'track-2', type: 'VIDEO', isMuted: false, isLocked: false, name: 'Overlay / FX' },
  { id: 'track-3', type: 'AUDIO', isMuted: false, isLocked: false, name: 'Audio 1' },
];

export default function App() {
  // --- STATE ---
  const [project, setProject] = useState<ProjectState>({
    id: 'proj-1',
    name: 'Untitled Project',
    currentTime: 0,
    duration: 30,
    isPlaying: false,
    zoom: 50,
    canvasSize: { width: 1280, height: 720 },
    snappingEnabled: true,
    assets: {},
    tracks: MOCK_TRACKS,
    clips: [],
    selectedClipId: null
  });

  const [panelMode, setPanelMode] = useState<'COLOR' | 'TRANSFORM' | 'AUDIO' | 'EFFECTS' | 'AI'>('TRANSFORM');
  const [paintMode, setPaintMode] = useState(false); // Mock rotoscope
  const [isExporting, setIsExporting] = useState(false);
  const [showGrid, setShowGrid] = useState(false);

  // --- REFS ---
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<WebGLRenderer>(new WebGLRenderer());
  const videoElementsRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const requestRef = useRef<number>();
  const startTimeRef = useRef<number>(0);
  const projectRef = useRef(project);

  useEffect(() => { projectRef.current = project; }, [project]);

  // --- INIT ---
  useEffect(() => {
    if (canvasRef.current) rendererRef.current.init(canvasRef.current);
  }, []);

  // --- LOOP ---
  const animate = useCallback((time: number) => {
    const proj = projectRef.current;
    
    if (proj.isPlaying) {
      const delta = (time - startTimeRef.current) / 1000;
      let newTime = proj.currentTime + delta;
      
      if (newTime >= proj.duration) {
        newTime = 0;
        setProject(p => ({ ...p, isPlaying: false, currentTime: 0 }));
      } else {
        setProject(p => ({ ...p, currentTime: newTime }));
      }
      startTimeRef.current = time;
    }

    renderFrame(proj.currentTime);
    requestRef.current = requestAnimationFrame(animate);
  }, []);

  useEffect(() => {
    requestRef.current = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(requestRef.current!);
  }, [animate]);

  useEffect(() => {
    if (project.isPlaying) startTimeRef.current = performance.now();
  }, [project.isPlaying]);

  // --- RENDER ---
  const renderFrame = (time: number) => {
    const renderer = rendererRef.current;
    if (!renderer) return;

    renderer.clear();

    const proj = projectRef.current;
    
    const activeClips = proj.clips.filter(clip => 
      time >= clip.startTime && time < (clip.startTime + clip.duration)
    ).sort((a, b) => a.zOrder - b.zOrder);

    activeClips.forEach(clip => {
      const asset = proj.assets[clip.assetId];
      // Null objects don't render visually, but logic would handle children (omitted for brevity)
      if (!asset || asset.type === MediaType.NULL) return;

      // --- KEYFRAME INTERPOLATION ---
      // We create a "Render Clip" with computed values based on time
      const computedClip = { ...clip };
      
      // Interpolate Transform
      computedClip.transform = {
        ...clip.transform,
        scale: getInterpolatedValue(clip, 'transform.scale', time, clip.transform.scale),
        rotation: getInterpolatedValue(clip, 'transform.rotation', time, clip.transform.rotation),
        positionX: getInterpolatedValue(clip, 'transform.positionX', time, clip.transform.positionX),
        positionY: getInterpolatedValue(clip, 'transform.positionY', time, clip.transform.positionY),
        opacity: getInterpolatedValue(clip, 'transform.opacity', time, clip.transform.opacity),
      };

      if (asset.type === MediaType.VIDEO) {
        let videoEl = videoElementsRef.current.get(asset.id);
        if (videoEl) {
          const clipTime = time - clip.startTime + clip.offset;
          if (Math.abs(videoEl.currentTime - clipTime) > 0.2) {
             videoEl.currentTime = clipTime;
          }
          // Audio Sync
          videoEl.volume = clip.trackId.includes('AUDIO') || !clip.trackId ? 0 : clip.audio.volume * (clip.trackId === 'track-3' ? 0 : 1);
          videoEl.playbackRate = clip.audio.pitch;

          if (canvasRef.current) {
             renderer.render(videoEl, computedClip, canvasRef.current.width, canvasRef.current.height, time);
          }
        }
      } else if (asset.type === MediaType.IMAGE) {
          // In real app, load Image object once. Here assuming we passed valid texture source
          // Just using a placeholder or previously loaded texture logic
          // For prototype, we skip image loading implementation details to focus on WebGL logic
      }
    });
  };

  // --- ASSET HANDLING ---
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const url = URL.createObjectURL(file);
    const assetId = crypto.randomUUID();
    
    const video = document.createElement('video');
    video.src = url;
    video.muted = false; // We control volume via prop
    video.playsInline = true;
    video.load();
    
    video.onloadedmetadata = () => {
      const newAsset: MediaAsset = {
        id: assetId,
        type: file.type.startsWith('video') ? MediaType.VIDEO : MediaType.IMAGE,
        src: url,
        name: file.name,
        duration: video.duration || 5
      };
      videoElementsRef.current.set(assetId, video);

      setProject(prev => {
        const newClip: Clip = {
            id: crypto.randomUUID(),
            assetId: assetId,
            trackId: 'track-1',
            startTime: prev.currentTime,
            duration: newAsset.duration,
            offset: 0,
            blendMode: BlendMode.NORMAL,
            color: { ...INITIAL_COLOR },
            transform: { ...INITIAL_TRANSFORM },
            audio: { ...INITIAL_AUDIO },
            effects: [],
            keyframes: {},
            zOrder: prev.clips.length + 1
        };
        return {
            ...prev,
            assets: { ...prev.assets, [assetId]: newAsset },
            clips: [...prev.clips, newClip],
            selectedClipId: newClip.id
        };
      });
    };
  };

  const addNullObject = () => {
      // Mock Null Object
      alert("Added Null Object (Logic placeholder)");
  };

  // --- LOGIC ---
  const updateSelectedClip = (update: Partial<Clip> | ((c: Clip) => Partial<Clip>)) => {
    setProject(prev => {
      if (!prev.selectedClipId) return prev;
      return {
        ...prev,
        clips: prev.clips.map(c => {
          if (c.id === prev.selectedClipId) {
             const changes = typeof update === 'function' ? update(c) : update;
             if (changes.color) changes.color = { ...c.color, ...changes.color };
             if (changes.transform) changes.transform = { ...c.transform, ...changes.transform };
             if (changes.audio) changes.audio = { ...c.audio, ...changes.audio };
             return { ...c, ...changes };
          }
          return c;
        })
      };
    });
  };

  const addKeyframe = (property: string) => {
      const clip = project.clips.find(c => c.id === project.selectedClipId);
      if(!clip) return;
      
      const localTime = project.currentTime - clip.startTime;
      if (localTime < 0 || localTime > clip.duration) return;

      // Get current value to store
      let currentVal = 0;
      if (property === 'transform.scale') currentVal = clip.transform.scale;
      if (property === 'transform.rotation') currentVal = clip.transform.rotation;
      if (property === 'transform.opacity') currentVal = clip.transform.opacity;
      if (property === 'transform.positionX') currentVal = clip.transform.positionX;

      const newKeyframe: Keyframe = {
          id: crypto.randomUUID(),
          time: localTime,
          value: currentVal,
          easing: 'LINEAR'
      };

      updateSelectedClip(c => ({
          keyframes: {
              ...c.keyframes,
              [property]: [...(c.keyframes[property] || []), newKeyframe]
          }
      }));
  };

  const addEffect = (type: Effect['type']) => {
      updateSelectedClip(c => ({
          effects: [...c.effects, { id: crypto.randomUUID(), type, intensity: 0.5 }]
      }));
  };

  // --- AI ---
  const handleAIReimagine = async () => {
      if(!canvasRef.current || !process.env.API_KEY) {
          alert("API Key required or Canvas empty");
          return;
      }
      
      // Capture Canvas
      const dataUrl = canvasRef.current.toDataURL('image/jpeg', 0.8);
      const base64Data = dataUrl.split(',')[1];

      try {
        const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
        
        // Use flash-image for simple tasks or pro for complex
        // This is a pseudo-call. Real API for image-to-image might differ or require upload
        // For text-to-text response about the image:
        const response = await ai.models.generateContent({
             model: "gemini-2.5-flash",
             contents: {
                 parts: [
                     { inlineData: { mimeType: 'image/jpeg', data: base64Data } },
                     { text: "Describe this video frame in extreme detail so I can recreate it with a different style." }
                 ]
             }
        });
        
        alert(`AI Analysis (Reimagine Step 1):\n${response.text}`);
      } catch (e) {
          console.error(e);
          alert("AI Error. Check console.");
      }
  };

  // --- SNAPPING HELPER ---
  const snap = (val: number, threshold = 10) => {
      if (!project.snappingEnabled) return val;
      if (Math.abs(val) < threshold) return 0; // Snap to center
      // Could add snap to other clips logic here
      return val;
  };

  const selectedClip = project.clips.find(c => c.id === project.selectedClipId);

  return (
    <div className="h-screen w-screen bg-zinc-950 text-zinc-200 flex flex-col overflow-hidden font-sans select-none">
      
      {/* HEADER */}
      <header className="h-12 border-b border-zinc-800 flex items-center justify-between px-4 bg-zinc-900 z-50">
        <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-indigo-600 rounded flex items-center justify-center shadow-lg shadow-indigo-500/20">
                <Box className="text-white w-5 h-5" />
            </div>
            <h1 className="font-bold text-lg tracking-tight">Lumina <span className="text-indigo-400 text-xs px-1.5 py-0.5 bg-indigo-500/10 rounded border border-indigo-500/20">PRO</span></h1>
        </div>
        
        <div className="flex items-center gap-2">
            <button onClick={() => setProject(p => ({...p, snappingEnabled: !p.snappingEnabled}))} className={`p-2 rounded hover:bg-zinc-800 ${project.snappingEnabled ? 'text-indigo-400' : 'text-zinc-600'}`}>
                <Magnet className="w-4 h-4" />
            </button>
            <button onClick={() => setShowGrid(!showGrid)} className={`p-2 rounded hover:bg-zinc-800 ${showGrid ? 'text-indigo-400' : 'text-zinc-600'}`}>
                <Grid className="w-4 h-4" />
            </button>
            <div className="w-px h-4 bg-zinc-800 mx-2"></div>
            <button onClick={handleAIReimagine} className="flex items-center gap-2 text-xs font-bold bg-gradient-to-r from-pink-500 to-purple-600 px-4 py-1.5 rounded-full hover:opacity-90 transition">
                <Wand2 className="w-3 h-3 text-white" /> Reimagine
            </button>
        </div>
      </header>

      {/* WORKSPACE */}
      <div className="flex-1 flex overflow-hidden">
        
        {/* LEFT TOOLBAR */}
        <div className="w-12 border-r border-zinc-800 bg-zinc-900 flex flex-col items-center py-4 gap-4 z-40">
            <ToolButton icon={<Move />} active={!paintMode} onClick={() => setPaintMode(false)} />
            <ToolButton icon={<Brush />} active={paintMode} onClick={() => setPaintMode(true)} />
            <ToolButton icon={<Zap />} onClick={() => addEffect('VHS')} />
            <ToolButton icon={<Box />} onClick={addNullObject} />
            <div className="flex-1" />
            <ToolButton icon={<Settings />} />
        </div>

        {/* CENTER PREVIEW */}
        <div className="flex-1 bg-zinc-950 relative flex items-center justify-center overflow-hidden">
            {/* Grid Overlay */}
            {showGrid && (
                <div className="absolute inset-0 pointer-events-none opacity-20 z-10" 
                     style={{ backgroundImage: 'linear-gradient(#333 1px, transparent 1px), linear-gradient(90deg, #333 1px, transparent 1px)', backgroundSize: '50px 50px' }}>
                </div>
            )}

            <div className="relative shadow-2xl ring-1 ring-zinc-800 bg-black z-0">
                <canvas 
                    ref={canvasRef} 
                    width={project.canvasSize.width} 
                    height={project.canvasSize.height} 
                    className="max-h-[70vh] max-w-[90vw] object-contain"
                />
            </div>
            
            {/* Transport Controls */}
            <div className="absolute bottom-6 flex items-center gap-4 bg-zinc-900/90 backdrop-blur rounded-full px-6 py-2 border border-zinc-700 shadow-xl z-20">
                <button onClick={() => setProject(p => ({...p, currentTime: 0}))}><Undo2 className="w-4 h-4 hover:text-indigo-400 transition"/></button>
                <button 
                onClick={() => setProject(p => ({...p, isPlaying: !p.isPlaying}))}
                className="w-12 h-12 bg-indigo-600 text-white rounded-full flex items-center justify-center hover:scale-105 transition shadow-lg shadow-indigo-600/20"
                >
                    {project.isPlaying ? <Pause className="fill-current w-5 h-5"/> : <Play className="fill-current ml-1 w-5 h-5"/>}
                </button>
                <div className="text-center">
                    <div className="text-xs font-mono font-bold text-white tracking-widest">{formatTime(project.currentTime)}</div>
                    <div className="text-[10px] text-zinc-500 font-mono">{Math.round(project.currentTime * 30)}f</div>
                </div>
            </div>
        </div>

        {/* RIGHT PROPERTIES PANEL */}
        {selectedClip ? (
            <div className="w-80 bg-zinc-900 border-l border-zinc-800 flex flex-col z-30 shadow-xl">
                {/* Tabs */}
                <div className="flex overflow-x-auto border-b border-zinc-800 no-scrollbar">
                    {['TRANSFORM', 'COLOR', 'EFFECTS', 'AUDIO'].map(m => (
                        <button 
                            key={m}
                            onClick={() => setPanelMode(m as any)} 
                            className={`px-4 py-3 text-[10px] font-bold uppercase tracking-wider whitespace-nowrap ${panelMode === m ? 'text-indigo-400 border-b-2 border-indigo-400 bg-zinc-800/50' : 'text-zinc-500 hover:text-zinc-300'}`}
                        >
                            {m}
                        </button>
                    ))}
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-6">
                    {panelMode === 'TRANSFORM' && (
                        <>
                            <div className="space-y-4">
                                <Label>3D Transform</Label>
                                <ControlGroup label="Scale" value={selectedClip.transform.scale} min={0} max={3} 
                                    onChange={v => updateSelectedClip({ transform: { ...selectedClip.transform, scale: v } })}
                                    onKeyframe={() => addKeyframe('transform.scale')}
                                />
                                <ControlGroup label="Position X" value={selectedClip.transform.positionX} min={-500} max={500} step={1}
                                    onChange={v => updateSelectedClip({ transform: { ...selectedClip.transform, positionX: snap(v) } })}
                                    onKeyframe={() => addKeyframe('transform.positionX')}
                                />
                                <ControlGroup label="Position Y" value={selectedClip.transform.positionY} min={-500} max={500} step={1}
                                    onChange={v => updateSelectedClip({ transform: { ...selectedClip.transform, positionY: snap(v) } })}
                                    onKeyframe={() => addKeyframe('transform.positionY')}
                                />
                                
                                <Label>Rotation (Perspective)</Label>
                                <ControlGroup label="Rotate Z" value={selectedClip.transform.rotation} min={-180} max={180} step={1}
                                    onChange={v => updateSelectedClip({ transform: { ...selectedClip.transform, rotation: v } })}
                                    onKeyframe={() => addKeyframe('transform.rotation')}
                                />
                                <ControlGroup label="Tilt X" value={selectedClip.transform.rotationX} min={-45} max={45} step={1}
                                    onChange={v => updateSelectedClip({ transform: { ...selectedClip.transform, rotationX: v } })}
                                />
                                <ControlGroup label="Pan Y" value={selectedClip.transform.rotationY} min={-45} max={45} step={1}
                                    onChange={v => updateSelectedClip({ transform: { ...selectedClip.transform, rotationY: v } })}
                                />
                                <ControlGroup label="Opacity" value={selectedClip.transform.opacity} min={0} max={1} 
                                    onChange={v => updateSelectedClip({ transform: { ...selectedClip.transform, opacity: v } })}
                                    onKeyframe={() => addKeyframe('transform.opacity')}
                                />
                            </div>
                            <div className="pt-4 border-t border-zinc-800">
                                <Label>Compositing</Label>
                                <select 
                                    className="w-full bg-zinc-800 border border-zinc-700 rounded p-2 text-xs mt-2"
                                    value={selectedClip.blendMode}
                                    onChange={(e) => updateSelectedClip({ blendMode: parseInt(e.target.value) })}
                                >
                                    <option value={BlendMode.NORMAL}>Normal</option>
                                    <option value={BlendMode.SCREEN}>Screen</option>
                                    <option value={BlendMode.MULTIPLY}>Multiply</option>
                                    <option value={BlendMode.OVERLAY}>Overlay</option>
                                    <option value={BlendMode.ADD}>Add (Linear Dodge)</option>
                                    <option value={BlendMode.DIFFERENCE}>Difference</option>
                                </select>
                            </div>
                        </>
                    )}

                    {panelMode === 'COLOR' && (
                         <>
                            <ControlGroup label="Exposure" icon={<Sun className="w-3 h-3"/>} value={selectedClip.color.exposure} min={-1} max={1} onChange={(v) => updateSelectedClip({ color: { ...selectedClip.color, exposure: v } })} />
                            <ControlGroup label="Contrast" icon={<Contrast className="w-3 h-3"/>} value={selectedClip.color.contrast} min={0} max={2} onChange={(v) => updateSelectedClip({ color: { ...selectedClip.color, contrast: v } })} />
                            <ControlGroup label="Saturation" icon={<Droplet className="w-3 h-3"/>} value={selectedClip.color.saturation} min={0} max={2} onChange={(v) => updateSelectedClip({ color: { ...selectedClip.color, saturation: v } })} />
                         </>
                    )}

                    {panelMode === 'EFFECTS' && (
                        <div className="space-y-4">
                            <div className="grid grid-cols-2 gap-2">
                                <EffectButton label="VHS" active={!!selectedClip.effects.find(e => e.type === 'VHS')} onClick={() => addEffect('VHS')} />
                                <EffectButton label="CRT" active={!!selectedClip.effects.find(e => e.type === 'CRT')} onClick={() => addEffect('CRT')} />
                                <EffectButton label="Grain" active={!!selectedClip.effects.find(e => e.type === 'FILM_GRAIN')} onClick={() => addEffect('FILM_GRAIN')} />
                                <EffectButton label="Pixel" active={!!selectedClip.effects.find(e => e.type === 'PIXELATE')} onClick={() => addEffect('PIXELATE')} />
                            </div>
                            
                            {selectedClip.effects.map(eff => (
                                <div key={eff.id} className="bg-zinc-800/50 p-3 rounded border border-zinc-700/50">
                                    <div className="flex justify-between mb-2">
                                        <span className="text-xs font-bold text-indigo-300">{eff.type}</span>
                                        <button onClick={() => updateSelectedClip(c => ({ effects: c.effects.filter(e => e.id !== eff.id) }))}><Trash2 className="w-3 h-3 text-red-400"/></button>
                                    </div>
                                    <input 
                                        type="range" min={0} max={1} step={0.01} 
                                        value={eff.intensity}
                                        onChange={(e) => updateSelectedClip(c => ({ effects: c.effects.map(x => x.id === eff.id ? { ...x, intensity: parseFloat(e.target.value)} : x) }))}
                                        className="w-full h-1 bg-zinc-700 rounded-lg appearance-none cursor-pointer"
                                    />
                                </div>
                            ))}
                        </div>
                    )}

                    {panelMode === 'AUDIO' && (
                        <>
                            <ControlGroup label="Volume" icon={<Volume2 className="w-3 h-3"/>} value={selectedClip.audio.volume} min={0} max={1} onChange={(v) => updateSelectedClip({ audio: { ...selectedClip.audio, volume: v } })} />
                            <ControlGroup label="Pitch / Speed" icon={<Music className="w-3 h-3"/>} value={selectedClip.audio.pitch} min={0.5} max={2} onChange={(v) => updateSelectedClip({ audio: { ...selectedClip.audio, pitch: v } })} />
                            <ControlGroup label="Reverb (Sim)" icon={<Zap className="w-3 h-3"/>} value={selectedClip.audio.reverb} min={0} max={1} onChange={(v) => updateSelectedClip({ audio: { ...selectedClip.audio, reverb: v } })} />
                            <div className="p-3 bg-zinc-800 rounded border border-zinc-700 mt-4">
                                <div className="text-[10px] uppercase font-bold text-zinc-500 mb-2">Equalizer</div>
                                <div className="flex gap-2 h-20 items-end justify-between px-2">
                                    {[1,2,3].map(i => <div key={i} className="w-4 bg-indigo-500/50 rounded-t" style={{height: `${40 + Math.random()*60}%`}}></div>)}
                                </div>
                            </div>
                        </>
                    )}
                </div>
            </div>
        ) : (
            <div className="w-80 bg-zinc-900 border-l border-zinc-800 flex flex-col items-center justify-center text-zinc-600 gap-2">
                <Layers className="w-8 h-8 opacity-20" />
                <span className="text-xs">Select a clip to edit</span>
            </div>
        )}
      </div>

      {/* TIMELINE (Bottom) */}
      <div className="h-64 bg-zinc-900 border-t border-zinc-800 flex flex-col">
        {/* Timeline Toolbar */}
        <div className="h-9 border-b border-zinc-800 flex items-center px-2 gap-2 bg-zinc-900 z-10">
            <label className="cursor-pointer bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1 rounded text-xs font-bold flex items-center gap-2 transition">
                <Plus className="w-3 h-3" /> Import Media
                <input type="file" className="hidden" accept="video/*,image/*" onChange={handleFileUpload} />
            </label>
            <div className="h-4 w-px bg-zinc-700 mx-2"></div>
            <button className="hover:bg-zinc-800 p-1 rounded" title="Split"><Scissors className="w-3 h-3" /></button>
            <button className="hover:bg-zinc-800 p-1 rounded" title="Add Keyframe"><Key className="w-3 h-3" /></button>
            <div className="flex-1"></div>
            <input 
                type="range" min={10} max={200} value={project.zoom} 
                onChange={(e) => setProject(p => ({...p, zoom: parseInt(e.target.value)}))}
                className="w-24"
            />
        </div>

        <div className="flex-1 overflow-auto relative">
             <div className="min-w-full relative h-full" style={{ width: `${project.duration * project.zoom}px` }}>
                {/* Ruler */}
                <div className="h-6 border-b border-zinc-800 bg-zinc-900/95 sticky top-0 z-20 flex items-end">
                    {Array.from({ length: Math.ceil(project.duration) }).map((_, i) => (
                        <div key={i} className="absolute bottom-0 border-l border-zinc-700 h-2 text-[9px] text-zinc-500 pl-1 select-none" style={{ left: `${i * project.zoom}px` }}>
                            {i}s
                        </div>
                    ))}
                </div>

                {/* Playhead */}
                <div className="absolute top-0 bottom-0 w-px bg-indigo-500 z-30 pointer-events-none" style={{ left: `${project.currentTime * project.zoom}px` }}>
                    <div className="w-3 h-3 -ml-1.5 bg-indigo-500 transform rotate-45 -mt-1.5 shadow-sm"></div>
                </div>

                {/* Tracks */}
                <div className="py-2 space-y-1">
                    {project.tracks.map(track => (
                        <div key={track.id} className="relative h-24 bg-zinc-800/20 border-y border-white/5 group">
                            {/* Track Header */}
                            <div className="sticky left-0 w-32 h-full bg-zinc-900 border-r border-zinc-800 absolute z-20 flex flex-col justify-center px-3 gap-1 backdrop-blur-sm">
                                <span className="text-xs font-medium text-zinc-400 flex items-center gap-2">
                                    {track.type === 'AUDIO' ? <Music className="w-3 h-3"/> : <Film className="w-3 h-3"/>}
                                    {track.name}
                                </span>
                                <div className="flex gap-2 opacity-50">
                                    <button className="hover:text-white"><Volume2 className="w-3 h-3"/></button>
                                    <button className="hover:text-white"><Layers className="w-3 h-3"/></button>
                                </div>
                            </div>

                            {/* Clips */}
                            {project.clips.filter(c => c.trackId === track.id).map(clip => (
                                <ClipItem 
                                    key={clip.id} 
                                    clip={clip} 
                                    asset={project.assets[clip.assetId]}
                                    zoom={project.zoom}
                                    isSelected={project.selectedClipId === clip.id}
                                    onSelect={() => setProject(p => ({ ...p, selectedClipId: clip.id, currentTime: clip.startTime }))}
                                />
                            ))}
                        </div>
                    ))}
                </div>
             </div>
        </div>
      </div>
    </div>
  );
}

// --- COMPONENT HELPERS ---

const ToolButton = ({ icon, active, onClick }: any) => (
    <button onClick={onClick} className={`p-3 rounded-xl transition ${active ? 'bg-indigo-600 text-white shadow-lg' : 'text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300'}`}>
        {React.cloneElement(icon, { size: 20 })}
    </button>
);

const Label = ({ children }: any) => <div className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest mt-2 mb-1">{children}</div>;

const ControlGroup = ({ label, icon, value, min, max, step = 0.01, onChange, onKeyframe }: any) => (
    <div className="space-y-1.5">
        <div className="flex justify-between items-center text-xs text-zinc-400">
            <span className="flex items-center gap-1.5 text-zinc-300">{icon} {label}</span>
            <div className="flex items-center gap-2">
                <span className="font-mono text-zinc-500 bg-zinc-800 px-1 rounded">{value.toFixed(2)}</span>
                {onKeyframe && (
                    <button onClick={onKeyframe} className="hover:text-indigo-400 p-0.5 rounded hover:bg-zinc-800" title="Add Keyframe">
                        <Diamond className="w-3 h-3" />
                    </button>
                )}
            </div>
        </div>
        <input 
            type="range" min={min} max={max} step={step} value={value} 
            onChange={(e) => onChange(parseFloat(e.target.value))}
            className="w-full h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer hover:bg-zinc-700 transition"
        />
    </div>
);

const EffectButton = ({ label, active, onClick }: any) => (
    <button 
        onClick={onClick}
        className={`px-3 py-2 rounded border text-xs font-bold transition ${active ? 'bg-indigo-500/20 border-indigo-500 text-indigo-300' : 'bg-zinc-800 border-zinc-700 hover:border-zinc-500 text-zinc-400'}`}
    >
        {label}
    </button>
);

const ClipItem = ({ clip, asset, zoom, isSelected, onSelect }: any) => {
    // Determine gradient based on type
    const bg = clip.trackId.includes('AUDIO') 
        ? 'from-emerald-900/40 to-emerald-800/20 border-emerald-700/50' 
        : 'from-indigo-900/40 to-purple-900/20 border-indigo-700/50';

    return (
        <div
            className={`absolute top-1 bottom-1 rounded-md overflow-hidden cursor-pointer group transition-all bg-gradient-to-br border backdrop-blur-sm ${isSelected ? 'ring-2 ring-white z-10' : ''} ${bg}`}
            style={{
                left: `${clip.startTime * zoom}px`,
                width: `${clip.duration * zoom}px`,
            }}
            onClick={(e) => { e.stopPropagation(); onSelect(); }}
        >
            <div className="h-full w-full flex flex-col justify-center px-2 relative">
                <span className="text-[10px] font-bold truncate text-white/80 relative z-10 shadow-sm flex items-center gap-2">
                    {asset?.name || 'Clip'} 
                    {/* Keyframe indicators */}
                    {Object.keys(clip.keyframes || {}).length > 0 && <Diamond className="w-2 h-2 text-yellow-400 fill-current" />}
                </span>
                
                {/* Pseudo-waveform */}
                {clip.trackId.includes('AUDIO') && (
                    <div className="absolute inset-0 opacity-30 flex items-center gap-0.5 px-1">
                        {Array.from({length: 20}).map((_,i) => <div key={i} className="flex-1 bg-emerald-400 rounded-full" style={{height: `${Math.random()*80}%`}}></div>)}
                    </div>
                )}
            </div>
        </div>
    );
};

const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 100);
    return `${mins}:${secs.toString().padStart(2, '0')}:${ms.toString().padStart(2, '0')}`;
};