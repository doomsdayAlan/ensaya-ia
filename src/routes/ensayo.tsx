import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  Square,
  Crown,
  Drama,
  Info,
  Mic,
  MicOff,
  Volume2,
  SkipBack,
  SkipForward,
  RotateCcw,
  Play,
  Pause,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { TopBar } from "@/components/TopBar";
import {
  getCurrentUserId,
  getPerfilUsuario,
  updateRehearsalSession,
  type ScriptLineWithCharacter,
} from "@/lib/rehearsal-data";
import { requestRehearsalFeedback } from "@/lib/ai/request-rehearsal-feedback";
import { requestInterpretationAdvice } from "@/lib/ai/request-interpretation-advice";
import { collectInterpretationTakes } from "@/lib/ai/collect-interpretation-takes";
import {
  INTERPRETATION_DISCLAIMER,
  TERMS_VERSION,
  shouldRequestInterpretation,
} from "@/lib/ai/interpretation";
import {
  humanIdsFor,
  isPresencialCast,
  participantNamesInCast,
  roleLabelFor,
  rolesForSession,
} from "@/lib/session-cast";
import { asignarParlamentosCompartidos, nombreDeHablantes } from "@/lib/script-line-speakers";
import {
  buildFeedback,
  canUseSpeechRecognition,
  canUseSpeechSynthesis,
  speechBrowserHint,
  effectiveMatchDifficulty,
  evaluateSpokenLine,
  listenForLine,
  normalizeSpeech,
  resolveRehearsalVoice,
  scoreRehearsal,
  speakLine,
  isSpeechCancelled,
  stopSpeaking,
} from "@/lib/rehearsal-ai";
import {
  consolidateScriptLines,
  loadActiveRehearsal,
  loadRecentRehearsalsSafe,
  loadScriptSetupSafe,
  saveLocalReport,
  type ActiveRehearsal,
  type RehearsalLineNote,
} from "@/lib/rehearsal-runtime";
import { getDemoScriptSetup } from "@/lib/demo-script";
import { withTimeout } from "@/lib/browser";
import {
  getGrabacionesGrupo,
  getGrupoParaScript,
  INDIVIDUAL_TAKE_GROUP,
  saveGrabacionGrupo,
} from "@/lib/grupos-api";
import { analyzeTakeBlob, createTakeId } from "@/lib/audio/analyze-take";
import { scoreProjectionLocal, scoreRhythmLocal } from "@/lib/audio/score-local";
import {
  clearTakeRegistry,
  listSessionTakeAnalyses,
  listSessionTakeAnalysesForParticipant,
  registerAnalyzedTake,
} from "@/lib/audio/take-registry";
import {
  averageParticipantScores,
  charactersForParticipant,
  groupProjectionMetric,
  notesForParticipant,
  recomputeScoreWithoutProjection,
  scoreParticipantLocal,
  spokenTranscriptCountFromNotes,
  type ParticipantReport,
} from "@/lib/participant-metrics";
import { loadProjectionReference, saveProjectionReference } from "@/lib/audio/voice-reference";
import { patchGrabacionAnalysis } from "@/lib/grupo-recordings";
import { resolveMemorizationMetric } from "@/lib/metrics-display";
import { desktopNotice, isOfflineMode, sessionSuccess } from "@/lib/session-prefs";

export const Route = createFileRoute("/ensayo")({
  component: Ensayo,
});

function Wave({ active }: { active?: boolean }) {
  return (
    <div className="flex items-end gap-0.5 h-5">
      {Array.from({ length: 14 }).map((_, i) => (
        <span
          key={i}
          className={`w-0.5 rounded-full ${active ? "bg-primary" : "bg-muted-foreground/40"}`}
          style={{ height: `${30 + Math.sin(i) * 30 + (i % 3) * 20}%` }}
        />
      ))}
    </div>
  );
}

/** Nivel real del micrófono del turno (AnalyserNode), no una animación fija. */
function MicLevelMeter({ stream }: { stream: MediaStream | null }) {
  const [level, setLevel] = useState(0);

  useEffect(() => {
    if (!stream) {
      setLevel(0);
      return;
    }
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    let frame = 0;
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) {
        const sample = (data[i] - 128) / 128;
        sum += sample * sample;
      }
      const rms = Math.min(1, Math.sqrt(sum / data.length) * 4);
      setLevel(rms);
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frame);
      source.disconnect();
      void context.close();
    };
  }, [stream]);

  return (
    <div className="mt-1 flex items-end gap-0.5 h-3" aria-hidden>
      {Array.from({ length: 12 }).map((_, index) => {
        const threshold = (index + 1) / 12;
        const on = level >= threshold * 0.85;
        return (
          <span
            key={index}
            className={`w-1 rounded-sm ${on ? "bg-primary" : "bg-muted-foreground/25"}`}
            style={{ height: `${30 + index * 6}%` }}
          />
        );
      })}
    </div>
  );
}

function Ensayo() {
  const nav = useNavigate();
  const listenRef = useRef<{ stop: () => void; reset: () => void } | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const lastTakeBlobRef = useRef<Blob | null>(null);
  const takeStartedAtRef = useRef<number>(0);
  const takeIdRef = useRef<string | null>(null);
  const takeLineIdRef = useRef<string | null>(null);
  const turnOpenedAtMsRef = useRef<number | null>(null);
  const takeTrackRef = useRef<MediaStreamTrack | null>(null);
  const takeBlockRef = useRef<string | null>(null);
  const pendingAnalysisRef = useRef<Set<Promise<unknown>>>(new Set());
  const [lastTakeUrl, setLastTakeUrl] = useState<string | null>(null);
  const [groupAudioUrls, setGroupAudioUrls] = useState<Record<string, string>>({});
  const advancingRef = useRef(false);
  const scoresRef = useRef<number[]>([]);
  /** Resultados finales de STT (también si no coinciden). */
  const finalTranscriptCountRef = useRef(0);
  /** Último error de reconocimiento en la sesión. */
  const sttErrorRef = useRef<string | null>(null);
  const skippedRef = useRef(0);
  const repeatedRef = useRef(0);
  const repeatedByParticipantRef = useRef<Record<string, number>>({});
  const lineNotesRef = useRef<RehearsalLineNote[]>([]);
  const failedLineIdRef = useRef<string | null>(null);
  const finalEvalTimerRef = useRef<number | null>(null);
  /** Interinos de líneas cortas: Chrome a menudo no entrega resultado final. */
  const interimEvalTimerRef = useRef<number | null>(null);
  const interimTextRef = useRef("");
  /** Aviso si una línea corta no recibe ningún STT en ~6 s. */
  const shortLineHintTimerRef = useRef<number | null>(null);
  const accumulatedFinalRef = useRef("");
  const playbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const playbackTimerRef = useRef<number | null>(null);
  const isPausedRef = useRef(false);
  const listenGenerationRef = useRef(0);

  const [activeConfig, setActiveConfig] = useState<ActiveRehearsal | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  useEffect(() => {
    setActiveConfig(loadActiveRehearsal());
    setSessionReady(true);
  }, []);
  const [connectionStatus, setConnectionStatus] = useState(
    "El botón redondo inicia o pausa el ensayo.",
  );
  const [isRehearsing, setIsRehearsing] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [closingMessage, setClosingMessage] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [activeLineIndex, setActiveLineIndex] = useState(0);
  const [transcript, setTranscript] = useState("");
  const [typedLine, setTypedLine] = useState("");
  const [lastScore, setLastScore] = useState<number | null>(null);
  const [micStream, setMicStream] = useState<MediaStream | null>(null);
  const [projectionRefLabel, setProjectionRefLabel] = useState(() => {
    const ref = loadProjectionReference();
    return ref ? `${ref.nivelMedianaDbfs.toFixed(1)} dBFS` : null;
  });
  const [recordingReference, setRecordingReference] = useState(false);
  /** En presencial (2+ humanos), el micrófono solo abre tras "Listo". */
  const [micArmed, setMicArmed] = useState(false);

  const { data: latest, isLoading: rehearsalLoading } = useQuery({
    queryKey: ["latest-rehearsal-v2"],
    queryFn: () => loadRecentRehearsalsSafe(1).then((rows) => rows[0] ?? null),
    enabled: sessionReady && !activeConfig,
  });
  const scriptId = activeConfig?.scriptId ?? latest?.script_id ?? undefined;
  const sceneId = activeConfig?.sceneId ?? latest?.scene_id ?? undefined;
  const { data: setup, isLoading: setupLoading } = useQuery({
    queryKey: ["script-setup-v2", scriptId, sceneId],
    queryFn: () => loadScriptSetupSafe(scriptId, sceneId),
    placeholderData: getDemoScriptSetup(),
  });
  const { data: profileData } = useQuery({
    queryKey: ["perfil-usuario"],
    queryFn: getPerfilUsuario,
  });
  const preferredVoice = profileData?.profile?.preferred_voice ?? null;

  const loading = (rehearsalLoading && !activeConfig) || setupLoading;
  const selectedCharacterId =
    activeConfig?.selectedCharacterId ?? latest?.selected_character_id ?? null;
  const selectedCharacter =
    setup?.characters.find((item) => item.id === selectedCharacterId) ??
    latest?.selectedCharacter ??
    null;
  const difficulty = activeConfig?.aiDifficulty ?? latest?.ai_difficulty ?? 50;
  const allowImprov = activeConfig?.allowImprov ?? latest?.allow_improv ?? true;
  const suggestEmotions = activeConfig?.suggestEmotions ?? latest?.suggest_emotions ?? true;
  const matchDifficulty = effectiveMatchDifficulty(difficulty, allowImprov);
  const mode = activeConfig?.mode ?? latest?.mode ?? "individual";
  const isGrupoMode = mode === "grupo";
  const isLecturaMode = mode === "lectura";
  const grupoId = activeConfig?.grupoId ?? null;
  const useProfileVoiceForAll = activeConfig?.useProfileVoiceForAll ?? false;
  const sessionRoles = useMemo(
    () =>
      rolesForSession({
        selectedCharacterId,
        sessionCast: activeConfig?.sessionCast,
      }),
    [selectedCharacterId, activeConfig?.sessionCast],
  );
  const humanCharacterIds = useMemo(() => humanIdsFor(sessionRoles), [sessionRoles]);
  const lines = useMemo(
    () =>
      asignarParlamentosCompartidos(
        consolidateScriptLines(setup?.lines ?? []),
        setup?.characters ?? [],
        humanCharacterIds,
        selectedCharacterId,
      ),
    [setup?.lines, setup?.characters, humanCharacterIds, selectedCharacterId],
  );
  const currentLine = lines[activeLineIndex] ?? null;
  const nextLine = lines[activeLineIndex + 1] ?? null;
  const afterLine = lines[activeLineIndex + 2] ?? null;
  const total = lines.length || latest?.total_lines || 1;
  const completed = Math.min(total, Math.max(activeLineIndex, scoresRef.current.length));
  const progress = Math.min(100, Math.round((completed / total) * 100));
  const isPresencial = isPresencialCast(activeConfig?.sessionCast);
  /** Grupo a distancia: flag explícito, o respaldo de ensayos ya empezados sin él. */
  const isRemoto =
    activeConfig?.remoto === true || (isGrupoMode && Boolean(grupoId) && !isPresencial);
  const remotoTomaStats = useMemo(() => {
    if (!isRemoto) return null;
    let utiles = 0;
    let propias = 0;
    for (const line of lines) {
      if (!groupAudioUrls[line.id]) continue;
      if (line.character_id && line.character_id === selectedCharacterId) propias += 1;
      else utiles += 1;
    }
    return { utiles, propias };
  }, [isRemoto, lines, groupAudioUrls, selectedCharacterId]);
  const participantNames = useMemo(
    () => participantNamesInCast(activeConfig?.sessionCast),
    [activeConfig?.sessionCast],
  );
  const multiHuman = participantNames.length >= 2;
  const isMyTurn = Boolean(currentLine && currentLine.character_id === selectedCharacterId);
  const turnLabel = roleLabelFor(currentLine?.character_id, sessionRoles);
  const humanTurnLabel = turnLabel === "voz" ? null : turnLabel;
  const isHumanTurn = Boolean(humanTurnLabel);
  /** Solo la toma de la línea actual en remoto (no humano): evita redisparar al cargar otras URLs. */
  const currentRemoteTakeUrl =
    isRemoto && currentLine && !isHumanTurn ? (groupAudioUrls[currentLine.id] ?? "") : "";
  const currentCharacterName = currentLine?.character?.name?.toUpperCase() ?? "PERSONAJE";
  const speechOk = canUseSpeechRecognition() && canUseSpeechSynthesis();
  const nextAfterCurrent = useMemo(() => {
    for (let i = activeLineIndex + 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line) continue;
      const label = roleLabelFor(line.character_id, sessionRoles);
      if (label !== "voz") {
        return {
          kind: "human" as const,
          label,
          characterName: line.character?.name ?? "Personaje",
        };
      }
      return {
        kind: "voice" as const,
        label: "voz",
        characterName: line.character?.name ?? "Voz",
      };
    }
    return null;
  }, [activeLineIndex, lines, sessionRoles]);
  const userLinesTotal = useMemo(
    () =>
      lines.filter((line) => line.character_id && humanCharacterIds.has(line.character_id)).length,
    [lines, humanCharacterIds],
  );

  const stopTake = () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    recorderRef.current = null;
    setMicStream(null);
  };

  const stopTakeAndGetBlob = () =>
    new Promise<Blob | null>((resolve) => {
      const recorder = recorderRef.current;
      if (!recorder || recorder.state === "inactive") {
        resolve(lastTakeBlobRef.current);
        return;
      }
      const stream = recorder.stream;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        recorderRef.current = null;
        if (!chunksRef.current.length) {
          resolve(lastTakeBlobRef.current);
          return;
        }
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        lastTakeBlobRef.current = blob;
        setLastTakeUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(blob);
        });
        resolve(blob);
      };
      recorder.stop();
    });

  const startTake = async (lineId?: string | null) => {
    stopTake();
    lastTakeBlobRef.current = null;
    takeTrackRef.current = null;
    const resolvedLineId = lineId || currentLine?.id || "line";
    takeLineIdRef.current = resolvedLineId;
    takeIdRef.current = createTakeId(resolvedLineId);
    turnOpenedAtMsRef.current = performance.now();
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      takeStartedAtRef.current = Date.now();
      takeTrackRef.current = stream.getAudioTracks()[0] ?? null;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (!chunksRef.current.length) return;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        lastTakeBlobRef.current = blob;
        setLastTakeUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(blob);
        });
      };
      recorder.start();
      recorderRef.current = recorder;
      setMicStream(stream);
      takeBlockRef.current = null;
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      takeBlockRef.current =
        name === "NotAllowedError" || name === "NotFoundError"
          ? "el micrófono no permitió grabar"
          : "no hubo tomas de audio válidas";
    }
  };

  const stopPlaybackAudio = () => {
    if (playbackTimerRef.current != null) {
      window.clearTimeout(playbackTimerRef.current);
      playbackTimerRef.current = null;
    }
    const audio = playbackAudioRef.current;
    playbackAudioRef.current = null;
    if (!audio) return;
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
  };
  const stopPlaybackAudioRef = useRef(stopPlaybackAudio);
  stopPlaybackAudioRef.current = stopPlaybackAudio;

  const playAudioUrl = (url: string) =>
    new Promise<void>((resolve) => {
      stopPlaybackAudio();
      const audio = new Audio(url);
      playbackAudioRef.current = audio;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (playbackTimerRef.current != null) {
          window.clearTimeout(playbackTimerRef.current);
          playbackTimerRef.current = null;
        }
        if (playbackAudioRef.current === audio) playbackAudioRef.current = null;
        resolve();
      };
      const armSafetyTimer = (ms: number) => {
        if (playbackTimerRef.current != null) {
          window.clearTimeout(playbackTimerRef.current);
        }
        playbackTimerRef.current = window.setTimeout(finish, ms);
      };
      // Mientras no haya metadata: tope amplio; luego duración real + 3 s.
      armSafetyTimer(120_000);
      audio.onloadedmetadata = () => {
        if (done) return;
        const seconds =
          Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration + 3 : 120;
        armSafetyTimer(seconds * 1000);
      };
      audio.onended = finish;
      audio.onerror = finish;
      void audio.play().catch(finish);
    });

  useEffect(() => {
    const sid = activeConfig?.scriptId ?? latest?.script_id;
    // Presencial: no cargar tomas del grupo. Remoto: scriptId+grupoId real.
    // Individual/Lectura: tomas propias (INDIVIDUAL_TAKE_GROUP) solo para listar, no auto-play.
    if (!sid || isPresencial) {
      setGroupAudioUrls({});
      return;
    }
    const takeGroupId = isRemoto ? grupoId : INDIVIDUAL_TAKE_GROUP;
    if (isRemoto && !takeGroupId) {
      setGroupAudioUrls({});
      return;
    }
    let cancelled = false;
    const created: string[] = [];
    void getGrabacionesGrupo(sid, takeGroupId)
      .then((urls) => {
        if (cancelled) {
          Object.values(urls).forEach((url) => URL.revokeObjectURL(url));
          return;
        }
        created.push(...Object.values(urls));
        setGroupAudioUrls(urls);
      })
      .catch(() => {
        if (!cancelled) setGroupAudioUrls({});
      });
    return () => {
      cancelled = true;
      created.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [isRemoto, isPresencial, activeConfig?.scriptId, latest?.script_id, grupoId]);

  const scheduleTakeAnalysis = (input: {
    lineId: string;
    blob: Blob;
    grupoId: string;
    scriptId: string;
    takeId: string;
    track: MediaStreamTrack | null;
    turnOpenedAtMs: number | null;
    turnClosedAtMs: number;
    sessionId: string | null;
    participantName?: string | null;
  }) => {
    // Fuera del camino crítico: no await aquí para no retrasar el avance.
    const job = (async () => {
      try {
        const analyzed = await analyzeTakeBlob({
          takeId: input.takeId,
          lineId: input.lineId,
          blob: input.blob,
          track: input.track,
          turnOpenedAtMs: input.turnOpenedAtMs,
          turnClosedAtMs: input.turnClosedAtMs,
        });
        registerAnalyzedTake({
          analyzed,
          sourceBlob: input.blob,
          sessionId: input.sessionId,
          participantName: input.participantName ?? null,
        });
        const userId = await getCurrentUserId();
        if (!userId) return;
        await patchGrabacionAnalysis({
          grupoId: input.grupoId,
          scriptId: input.scriptId,
          lineId: input.lineId,
          userId,
          takeId: input.takeId,
          analysis: {
            takeId: analyzed.analysis.takeId,
            durationMs: analyzed.analysis.durationMs,
            demoraEntradaMs: analyzed.analysis.demoraEntradaMs,
            silenciosInternosMs: analyzed.analysis.silenciosInternosMs,
            finParlamentoMs: analyzed.analysis.finParlamentoMs,
            segmentos: analyzed.analysis.segmentos,
            nivelMedianaDbfs: analyzed.analysis.nivelMedianaDbfs,
            fondoDbfs: analyzed.analysis.fondoDbfs,
            saturacionSevera: analyzed.analysis.saturacionSevera,
            fraccionCercaMaximo: analyzed.analysis.fraccionCercaMaximo,
            incidencias: analyzed.analysis.incidencias,
            turnOpenedAtMs: analyzed.analysis.turnOpenedAtMs,
            turnClosedAtMs: analyzed.analysis.turnClosedAtMs,
          },
        });
      } catch {
        // El ensayo no depende del análisis acústico.
      }
    })();
    pendingAnalysisRef.current.add(job);
    void job.finally(() => pendingAnalysisRef.current.delete(job));
  };

  const persistTake = async (line: ScriptLineWithCharacter, blob: Blob | null) => {
    if (!blob?.size || !line.id) return;
    const sid = activeConfig?.scriptId ?? setup?.script?.id ?? latest?.script_id;
    if (!sid) return;
    const participantName = roleLabelFor(line.character_id, sessionRoles);
    const resolvedParticipant =
      participantName !== "voz" ? participantName : (humanTurnLabel ?? null);
    let resolvedGrupoId = isRemoto ? grupoId : INDIVIDUAL_TAKE_GROUP;
    if (isRemoto && !resolvedGrupoId) {
      try {
        resolvedGrupoId = (await getGrupoParaScript(sid))?.grupoId ?? null;
      } catch {
        return;
      }
    }
    if (!resolvedGrupoId) return;
    const takeId = takeIdRef.current ?? createTakeId(line.id);
    const turnClosedAtMs = performance.now();
    const sessionId = activeConfig?.supabaseSessionId ?? activeConfig?.startedAt ?? null;
    try {
      const saved = await saveGrabacionGrupo({
        grupoId: resolvedGrupoId,
        scriptId: sid,
        sceneId: activeConfig?.sceneId ?? setup?.scene?.id ?? latest?.scene_id ?? null,
        sceneTitle: setup?.scene?.title ?? null,
        lineId: line.id,
        characterId: line.character_id,
        characterName: line.character?.name ?? selectedCharacter?.name ?? "Actor",
        participantName: resolvedParticipant,
        blob,
        durationSec: takeStartedAtRef.current
          ? Math.max(0, (Date.now() - takeStartedAtRef.current) / 1000)
          : null,
        takeId,
        sessionId,
      });
      // Remoto/individual: acumular URL para listado (auto-play solo usa isRemoto).
      if (!isPresencial) {
        setGroupAudioUrls((prev) => {
          const next = { ...prev };
          if (prev[line.id]) URL.revokeObjectURL(prev[line.id]);
          next[line.id] = saved.audioUrl;
          return next;
        });
      }
      scheduleTakeAnalysis({
        lineId: line.id,
        blob,
        grupoId: resolvedGrupoId,
        scriptId: sid,
        takeId,
        track: takeTrackRef.current,
        turnOpenedAtMs: turnOpenedAtMsRef.current,
        turnClosedAtMs,
        sessionId,
        participantName: resolvedParticipant,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/quota|almacenamiento|storage|QuotaExceeded/i.test(message)) {
        toast.error(message);
      }
      // La toma local sigue disponible aunque no se pueda persistir.
    }
  };

  const clearShortLineTimers = () => {
    if (interimEvalTimerRef.current != null) {
      window.clearTimeout(interimEvalTimerRef.current);
      interimEvalTimerRef.current = null;
    }
    if (shortLineHintTimerRef.current != null) {
      window.clearTimeout(shortLineHintTimerRef.current);
      shortLineHintTimerRef.current = null;
    }
    interimTextRef.current = "";
  };

  const stopListen = () => {
    listenGenerationRef.current += 1;
    if (finalEvalTimerRef.current != null) {
      window.clearTimeout(finalEvalTimerRef.current);
      finalEvalTimerRef.current = null;
    }
    clearShortLineTimers();
    accumulatedFinalRef.current = "";
    listenRef.current?.stop();
    listenRef.current = null;
    setIsListening(false);
    stopTake();
  };
  const stopListenRef = useRef(stopListen);
  stopListenRef.current = stopListen;

  const recordLineNote = (
    line: ScriptLineWithCharacter | undefined,
    opts?: {
      skipped?: boolean;
      score?: number;
      spoken?: string | null;
      attempt?: number | null;
      failed?: boolean;
      unreached?: boolean;
    },
  ) => {
    if (!line) return;
    const participant = roleLabelFor(line.character_id, sessionRoles);
    lineNotesRef.current.push({
      lineId: line.id,
      order: lineNotesRef.current.length + 1,
      characterName: line.character?.name ?? selectedCharacter?.name ?? "Actor",
      text: line.text,
      skipped: Boolean(opts?.skipped),
      score: typeof opts?.score === "number" ? opts.score : null,
      spoken: opts?.spoken ?? null,
      attempt: opts?.attempt ?? null,
      failed: Boolean(opts?.failed),
      unreached: Boolean(opts?.unreached),
      participantName: participant !== "voz" ? participant : null,
    });
  };

  const finishRehearsal = async (reason: "done" | "manual") => {
    setConfirmFinish(false);
    isPausedRef.current = false;
    setIsPaused(false);
    stopListen();
    stopSpeaking();
    stopPlaybackAudio();
    setIsRehearsing(false);
    setIsSpeaking(false);

    /** Await con tope: si falla o se excede, sigue con el respaldo (móvil no debe quedarse colgado). */
    const awaitStep = async <T,>(
      step: string,
      promise: Promise<T>,
      ms: number,
      fallback: T,
    ): Promise<T> => {
      try {
        return await withTimeout(promise, ms);
      } catch (error) {
        console.error(`[Ensaya IA] finishRehearsal · ${step}`, error);
        return fallback;
      }
    };

    try {
      // Esperar análisis en segundo plano (máx. 6 s). No bloquea el avance durante el ensayo.
      let analysisWaitTimedOut = false;
      if (pendingAnalysisRef.current.size) {
        setClosingMessage("Analizando audio…");
        const settled = Promise.allSettled([...pendingAnalysisRef.current]);
        const waitResult = await awaitStep(
          "análisis de audio",
          Promise.race([
            settled.then(() => "done" as const),
            new Promise<"timeout">((resolve) => window.setTimeout(() => resolve("timeout"), 6000)),
          ]),
          6500,
          "timeout" as const,
        );
        analysisWaitTimedOut = waitResult === "timeout";
      }

      const repeated = repeatedRef.current;
      if (reason === "manual" && !isLecturaMode) {
        const acceptedIds = new Set(
          lineNotesRef.current
            .filter((note) => !note.failed && !note.unreached && typeof note.score === "number")
            .map((note) => note.lineId),
        );
        for (const line of lines) {
          if (!line.character_id || !humanCharacterIds.has(line.character_id)) continue;
          if (acceptedIds.has(line.id)) continue;
          recordLineNote(line, { skipped: true, score: 0, unreached: true });
        }
      }
      // Incluye omitidas explícitas y no alcanzadas al finalizar (no solo skippedRef).
      const skipped = Math.max(
        skippedRef.current,
        lineNotesRef.current.filter((note) => note.skipped || note.unreached).length,
      );
      const completedLines = Math.min(lines.length, activeLineIndex + (reason === "done" ? 1 : 0));
      const userLinesCompleted = scoresRef.current.length;
      const isLectura = mode === "lectura";
      const sessionKey = activeConfig?.supabaseSessionId ?? activeConfig?.startedAt ?? null;
      const spokenByLineId: Record<string, string | null | undefined> = {};
      for (const note of lineNotesRef.current) {
        if (note.spoken) spokenByLineId[note.lineId] = note.spoken;
      }
      const cueByLineId: Record<string, string | null | undefined> = {};
      for (const line of lines) {
        if (line.character_id && humanCharacterIds.has(line.character_id)) {
          cueByLineId[line.id] = line.cue ?? "";
        }
      }
      const endedAt = new Date().toISOString();
      const profile = profileData?.profile;
      const takeScriptId = activeConfig?.scriptId ?? setup?.script?.id ?? latest?.script_id ?? null;
      const takeSceneId = activeConfig?.sceneId ?? setup?.scene?.id ?? latest?.scene_id ?? null;
      const takeGroupId = isRemoto ? grupoId : INDIVIDUAL_TAKE_GROUP;
      const spokenByLine = new Map(
        lineNotesRef.current.map((note) => [note.lineId, note.spoken ?? ""]),
      );

      let memorization = 0;
      let clarity = 0;
      let expression = 0;
      let rhythm = 0;
      let projection = 0;
      let score = 0;
      let metricsV2: NonNullable<
        import("@/lib/rehearsal-runtime").LocalRehearsalReport["metricsV2"]
      > = {
        rhythm: { value: null, status: "sin_audio", motivo: null, details: [] },
        projection: { value: null, status: "sin_audio", motivo: null, details: [] },
        memorization: { value: null, status: "ok", motivo: null },
        coveragePartial: false,
        rubricVersion: null,
        interpretationMode: "rubrica",
      };
      let feedback = isLectura
        ? "Modo lectura: se reprodujeron las líneas sin evaluar memorización."
        : "";
      let feedbackSource: "gemini" | "local" = "local";
      let feedbackModel: string | null = null;
      let feedbackReason: string | null = isOfflineMode() ? "no hay conexión" : null;
      let interpretation: {
        disclaimer: string;
        notice: string | null;
        source: string;
        model: string | null;
        reason: string | null;
        lines: Array<{
          lineId: string;
          detectedExpressions: Array<{ name: string; score: number }>;
          expectedEmotion: string;
          alignment: string;
          tips: string;
          intonation?: string;
          pauses?: string;
          volume?: string;
          rhythm?: string;
          intention?: string;
        }>;
      } | null = null;
      let participantsReports: ParticipantReport[] | null = null;
      let reportCharacterName = selectedCharacter?.name ?? "Actor";

      if (multiHuman && !isLectura) {
        const cast = activeConfig?.sessionCast ?? null;
        const characters = (setup?.characters ?? []).map((c) => ({ id: c.id, name: c.name }));
        participantsReports = [];
        for (const person of participantNames) {
          const { characterIds, characterNames } = charactersForParticipant(
            cast,
            person,
            characters,
          );
          const personLineIds = new Set(
            lines
              .filter((line) => line.character_id && characterIds.includes(line.character_id))
              .map((line) => line.id),
          );
          const personCues: Record<string, string | null | undefined> = {};
          const personSpoken: Record<string, string | null | undefined> = {};
          for (const lineId of personLineIds) {
            personCues[lineId] = cueByLineId[lineId];
            personSpoken[lineId] = spokenByLineId[lineId];
          }
          const personTakes = listSessionTakeAnalysesForParticipant(person, sessionKey);
          const personNotes = notesForParticipant(lineNotesRef.current, person);
          const personTranscriptCount = spokenTranscriptCountFromNotes(personNotes);
          let bundle = scoreParticipantLocal({
            participantName: person,
            characterIds,
            characterNames,
            lineNotes: lineNotesRef.current,
            linesTotal: personLineIds.size || 1,
            repeated: repeatedByParticipantRef.current[person] ?? 0,
            takes: personTakes,
            spokenByLineId: personSpoken,
            cueByLineId: personCues,
            isLectura: false,
            analysisWaitTimedOut,
            // STT solo de esta persona (notas con spoken); no heredar el de la sesión.
            finalTranscriptCount: personTranscriptCount,
            sttError: null,
            finishReason: reason,
          });

          const personFallback = buildFeedback({
            memorization: bundle.memorization,
            completed: completedLines,
            total: lines.length,
            skipped: bundle.skippedLines,
          });
          let personFeedback = personFallback;
          let personFeedbackSource: "gemini" | "local" = "local";
          let personFeedbackModel: string | null = null;
          let personFeedbackReason: string | null = isOfflineMode() ? "no hay conexión" : null;
          if (activeConfig?.feedbackEnabled !== false && !isOfflineMode()) {
            const notes = await awaitStep(
              `notas Gemini (${person})`,
              requestRehearsalFeedback({
                data: {
                  scriptTitle: setup?.script?.title ?? "Sin libreto",
                  sceneTitle: setup?.scene?.title ?? "Sin escena",
                  characterName: characterNames.join(", ") || person,
                  memorization: bundle.memorization,
                  completed: completedLines,
                  total: lines.length,
                  skipped: bundle.skippedLines,
                  difficulty,
                  mode,
                },
              }),
              12_000,
              null,
            );
            if (notes?.text) {
              personFeedback = notes.text;
              personFeedbackSource = notes.source === "gemini" ? "gemini" : "local";
              personFeedbackModel = notes.model ?? null;
              personFeedbackReason = notes.reason ?? null;
            } else {
              personFeedback = personFallback;
              personFeedbackSource = "local";
              personFeedbackReason = personFeedbackReason ?? "tiempo agotado o sin respuesta";
            }
          }

          let personInterpretation: ParticipantReport["interpretation"] = null;
          const personInterpLines = lines
            .filter((line) => line.character_id && characterIds.includes(line.character_id))
            .map((line) => ({
              lineId: line.id,
              text: line.text,
              cue: line.cue ?? "",
              baseEmotion: line.character?.base_emotion ?? "",
              spoken: spokenByLine.get(line.id) ?? "",
            }));
          const wantsInterpretation =
            Boolean(
              takeScriptId && takeGroupId && profile?.user_id && profile.user_id !== "guest",
            ) &&
            shouldRequestInterpretation({
              mode,
              termsAccepted: profile?.terms_version === TERMS_VERSION,
              audioEnabled: profile?.interpretation_audio_enabled !== false,
              offline: isOfflineMode(),
              hasTakes: personInterpLines.length > 0,
            });
          if (wantsInterpretation && takeScriptId && takeGroupId && profile?.user_id) {
            setClosingMessage(`Analizando interpretación de ${person}…`);
            try {
              const collected = await awaitStep(
                `tomas de interpretación (${person})`,
                collectInterpretationTakes({
                  scriptId: takeScriptId,
                  sceneId: takeSceneId,
                  grupoId: takeGroupId,
                  userId: profile.user_id,
                  sceneTitle: setup?.scene?.title ?? "",
                  lines: personInterpLines,
                }),
                10_000,
                { takes: [], notice: "tiempo agotado", dropReason: "tiempo agotado" },
              );
              if (collected.takes.length > 0) {
                const result = await awaitStep(
                  `rúbrica Gemini (${person})`,
                  requestInterpretationAdvice({
                    data: { takes: collected.takes },
                  }),
                  20_000,
                  { advice: null, mode: "rubrica" as const, rubricScores: null },
                );
                personInterpretation = result.advice ?? null;
                if (personInterpretation && collected.notice && !personInterpretation.notice) {
                  personInterpretation = { ...personInterpretation, notice: collected.notice };
                }
                const interpMode =
                  result.mode === "consejos" || result.mode === "rubrica" ? result.mode : "rubrica";
                let nextMetrics = {
                  ...bundle.metricsV2,
                  interpretationMode: interpMode,
                };
                const rubric = result.rubricScores;
                const rubricHasScore =
                  rubric &&
                  (typeof rubric.clarity.value === "number" ||
                    typeof rubric.expression.value === "number");
                if (rubric && rubricHasScore) {
                  nextMetrics = {
                    ...nextMetrics,
                    clarity: {
                      value: rubric.clarity.value,
                      status: rubric.clarity.status,
                      motivo: rubric.clarity.motivo,
                      evaluated: rubric.clarity.evaluated,
                      attempted: rubric.clarity.attempted,
                      planned: Math.max(1, personLineIds.size),
                      source: "gemini_rubrica",
                    },
                    expression: {
                      value: rubric.expression.value,
                      status: rubric.expression.status,
                      motivo: rubric.expression.motivo,
                      evaluated: rubric.expression.evaluated,
                      attempted: rubric.expression.attempted,
                      planned: Math.max(1, personLineIds.size),
                      source: "gemini_rubrica",
                    },
                    rubricVersion: rubric.rubricVersion,
                    coveragePartial:
                      rubric.clarity.status === "muestra_parcial" ||
                      rubric.expression.status === "muestra_parcial" ||
                      bundle.metricsV2.rhythm.status === "muestra_parcial",
                  };
                }
                const nextClarity =
                  typeof nextMetrics.clarity?.value === "number"
                    ? nextMetrics.clarity.value
                    : bundle.clarity;
                const nextExpression =
                  typeof nextMetrics.expression?.value === "number"
                    ? nextMetrics.expression.value
                    : bundle.expression;
                const nextScore = recomputeScoreWithoutProjection({
                  memorization: bundle.memorization,
                  clarity: nextClarity,
                  expression: nextExpression,
                  rhythm:
                    typeof bundle.metricsV2.rhythm.value === "number"
                      ? bundle.metricsV2.rhythm.value
                      : null,
                  clarityMetric: nextMetrics.clarity,
                  expressionMetric: nextMetrics.expression,
                });
                bundle = {
                  ...bundle,
                  clarity: nextClarity,
                  expression: nextExpression,
                  score: nextScore,
                  metricsV2: nextMetrics,
                };
              } else {
                const dropReason =
                  takeBlockRef.current ?? collected.dropReason ?? "no hubo tomas de audio válidas";
                personInterpretation = {
                  disclaimer: INTERPRETATION_DISCLAIMER,
                  notice: dropReason,
                  source: "template",
                  model: null,
                  reason: dropReason,
                  lines: [],
                };
              }
            } catch (error) {
              const failReason = error instanceof Error ? error.message : "no hay conexión";
              personInterpretation = {
                disclaimer: INTERPRETATION_DISCLAIMER,
                notice: failReason,
                source: "template",
                model: null,
                reason: failReason,
                lines: [],
              };
            }
          }

          participantsReports.push({
            ...bundle,
            feedback: personFeedback,
            feedbackSource: personFeedbackSource,
            feedbackModel: personFeedbackModel,
            feedbackReason: personFeedbackReason,
            interpretation: personInterpretation,
          });
        }

        const averages = averageParticipantScores(participantsReports);
        memorization = averages.memorization;
        clarity = averages.clarity;
        expression = averages.expression;
        rhythm = averages.rhythm;
        projection = 0;
        score = averages.score;
        const first = participantsReports[0];
        reportCharacterName = first?.characterNames[0] ?? first?.participantName ?? "Actor";
        // Métricas de sesión = promedios; no copiar Claridad/Expresión/Ritmo del primero.
        metricsV2 = {
          memorization: {
            value: memorization,
            status: "ok",
            motivo: "promedio de participantes",
          },
          clarity: {
            value: clarity,
            status: "ok",
            motivo: "promedio de participantes",
            evaluated: participantsReports.length,
            attempted: participantsReports.length,
            planned: participantsReports.length,
            source: "promedio_elenco",
          },
          expression: {
            value: expression,
            status: "ok",
            motivo: "promedio de participantes",
            evaluated: participantsReports.length,
            attempted: participantsReports.length,
            planned: participantsReports.length,
            source: "promedio_elenco",
          },
          rhythm: {
            value: rhythm,
            status: "ok",
            motivo: "promedio de participantes",
            details: [],
            planned: userLinesTotal || 1,
          },
          projection: { ...groupProjectionMetric(), planned: userLinesTotal || 1 },
          coveragePartial: participantsReports.some((p) => Boolean(p.metricsV2.coveragePartial)),
          rubricVersion: null,
          interpretationMode: "rubrica",
        };
        feedback =
          participantsReports
            .map((p) => `${p.participantName}: ${p.feedback ?? ""}`)
            .join("\n\n") ||
          buildFeedback({
            memorization,
            completed: completedLines,
            total: lines.length,
            skipped,
          });
        feedbackSource = participantsReports.some((p) => p.feedbackSource === "gemini")
          ? "gemini"
          : "local";
        // La interpretación va por participante (person.interpretation); no copiar solo la del primero.
        interpretation = null;
      } else {
        // Ensayo individual (o lectura): flujo previo, con Proyección normal.
        const scored = isLectura
          ? {
              memorization: 0,
              clarity: 0,
              expression: 0,
              rhythm: 0,
              projection: 0,
              score: 0,
            }
          : scoreRehearsal({
              userLineScores: scoresRef.current,
              skipped,
              repeated,
              userLinesCompleted,
              userLinesTotal: userLinesTotal || Math.max(1, userLinesCompleted),
            });
        memorization = scored.memorization;
        clarity = scored.clarity;
        expression = scored.expression;
        rhythm = scored.rhythm;
        projection = scored.projection;
        score = scored.score;
        const sessionTakes = listSessionTakeAnalyses(sessionKey);
        const plannedUserLines = userLinesTotal || Math.max(1, userLinesCompleted);
        let rhythmV2 = isLectura
          ? { value: null, status: "sin_audio" as const, motivo: "modo lectura", details: [] }
          : scoreRhythmLocal({ takes: sessionTakes, spokenByLineId, cueByLineId });
        let projectionV2 = isLectura
          ? { value: null, status: "sin_audio" as const, motivo: "modo lectura", details: [] }
          : scoreProjectionLocal({
              takes: sessionTakes,
              reference: loadProjectionReference(),
            });
        if (analysisWaitTimedOut && !isLectura) {
          if (sessionTakes.length === 0) {
            rhythmV2 = {
              value: null,
              status: "sin_evaluar",
              motivo: "análisis de audio incompleto",
              details: rhythmV2.details,
            };
            projectionV2 = {
              value: null,
              status: "sin_evaluar",
              motivo: "análisis de audio incompleto",
              details: projectionV2.details,
            };
          } else {
            rhythmV2 = {
              ...rhythmV2,
              status: typeof rhythmV2.value === "number" ? "muestra_parcial" : "sin_evaluar",
              motivo: "análisis de audio incompleto",
            };
            projectionV2 = {
              ...projectionV2,
              status: typeof projectionV2.value === "number" ? "muestra_parcial" : "sin_evaluar",
              motivo: "análisis de audio incompleto",
            };
          }
        }
        if (typeof rhythmV2.value === "number") rhythm = rhythmV2.value;
        if (typeof projectionV2.value === "number") projection = projectionV2.value;
        const hasSpokenNote = lineNotesRef.current.some((note) => Boolean(note.spoken?.trim()));
        const memorizationV2 = resolveMemorizationMetric({
          isLectura,
          acceptedCount: scoresRef.current.length,
          finalTranscriptCount: finalTranscriptCountRef.current,
          sttError: sttErrorRef.current,
          hasSpokenNote,
          memorization,
          skipped,
          finishReason: reason,
        });
        metricsV2 = {
          rhythm: { ...rhythmV2, planned: plannedUserLines },
          projection: { ...projectionV2, planned: plannedUserLines },
          memorization: memorizationV2,
          coveragePartial:
            analysisWaitTimedOut && sessionTakes.length > 0
              ? true
              : rhythmV2.status === "muestra_parcial" || projectionV2.status === "muestra_parcial",
          rubricVersion: null,
          interpretationMode: "rubrica",
        };
        // Sin habla (u omisión / sin STT): no usar respaldo local 0%/35% como si fuera evaluación.
        if (memorizationV2.status === "sin_transcripcion" || !hasSpokenNote) {
          metricsV2 = {
            ...metricsV2,
            clarity: {
              value: null,
              status: "sin_evaluar",
              motivo: memorizationV2.motivo ?? "sin evidencia de voz",
              evaluated: 0,
              attempted: plannedUserLines,
              source: "local",
            },
            expression: {
              value: null,
              status: "sin_evaluar",
              motivo: memorizationV2.motivo ?? "sin evidencia de voz",
              evaluated: 0,
              attempted: plannedUserLines,
              source: "local",
            },
          };
        }
        const recomputeScore = () => {
          const vals: number[] = [];
          if (typeof memorizationV2.value === "number") vals.push(memorizationV2.value);
          if (metricsV2.clarity) {
            if (typeof metricsV2.clarity.value === "number") vals.push(metricsV2.clarity.value);
          } else if (!isLectura) {
            vals.push(clarity);
          }
          if (metricsV2.expression) {
            if (typeof metricsV2.expression.value === "number")
              vals.push(metricsV2.expression.value);
          } else if (!isLectura) {
            vals.push(expression);
          }
          if (typeof rhythmV2.value === "number") vals.push(rhythmV2.value);
          if (typeof projectionV2.value === "number") vals.push(projectionV2.value);
          return vals.length ? Math.round(vals.reduce((sum, n) => sum + n, 0) / vals.length) : 0;
        };
        score = recomputeScore();
        const fallbackFeedback = isLectura
          ? "Modo lectura: se reprodujeron las líneas sin evaluar memorización."
          : buildFeedback({
              memorization,
              completed: completedLines,
              total: lines.length,
              skipped,
            });
        feedback = fallbackFeedback;
        const wantsAiNotes =
          !isLectura && activeConfig?.feedbackEnabled !== false && !isOfflineMode();
        if (wantsAiNotes) {
          const notes = await awaitStep(
            "notas Gemini",
            requestRehearsalFeedback({
              data: {
                scriptTitle: setup?.script?.title ?? "Sin libreto",
                sceneTitle: setup?.scene?.title ?? "Sin escena",
                characterName: selectedCharacter?.name ?? "Actor",
                memorization,
                completed: completedLines,
                total: lines.length,
                skipped,
                difficulty,
                mode,
              },
            }),
            12_000,
            null,
          );
          if (notes?.text) {
            feedback = notes.text;
            feedbackSource = notes.source === "gemini" ? "gemini" : "local";
            feedbackModel = notes.model ?? null;
            feedbackReason = notes.reason ?? null;
          } else {
            feedback = fallbackFeedback;
            feedbackSource = "local";
            feedbackReason = "tiempo agotado o sin respuesta";
          }
        }

        const interpretationLines = lines
          .filter((line) => line.character_id && humanCharacterIds.has(line.character_id))
          .map((line) => ({
            lineId: line.id,
            text: line.text,
            cue: line.cue ?? "",
            baseEmotion: line.character?.base_emotion ?? "",
            spoken: spokenByLine.get(line.id) ?? "",
          }));
        const wantsInterpretation =
          Boolean(takeScriptId && takeGroupId && profile?.user_id && profile.user_id !== "guest") &&
          shouldRequestInterpretation({
            mode,
            termsAccepted: profile?.terms_version === TERMS_VERSION,
            audioEnabled: profile?.interpretation_audio_enabled !== false,
            offline: isOfflineMode(),
            hasTakes: interpretationLines.length > 0,
          });
        if (wantsInterpretation && takeScriptId && takeGroupId && profile?.user_id) {
          setClosingMessage("Analizando la interpretación…");
          try {
            const collected = await awaitStep(
              "tomas de interpretación",
              collectInterpretationTakes({
                scriptId: takeScriptId,
                sceneId: takeSceneId,
                grupoId: takeGroupId,
                userId: profile.user_id,
                sceneTitle: setup?.scene?.title ?? "",
                lines: interpretationLines,
              }),
              10_000,
              { takes: [], notice: "tiempo agotado", dropReason: "tiempo agotado" },
            );
            if (collected.takes.length > 0) {
              const result = await awaitStep(
                "rúbrica Gemini",
                requestInterpretationAdvice({ data: { takes: collected.takes } }),
                20_000,
                { advice: null, mode: "rubrica" as const, rubricScores: null },
              );
              interpretation = result.advice ?? null;
              if (interpretation && collected.notice && !interpretation.notice) {
                interpretation = { ...interpretation, notice: collected.notice };
              }
              const interpMode =
                result.mode === "consejos" || result.mode === "rubrica" ? result.mode : "rubrica";
              metricsV2 = { ...metricsV2, interpretationMode: interpMode };
              const rubric = result.rubricScores;
              const rubricHasScore =
                rubric &&
                (typeof rubric.clarity.value === "number" ||
                  typeof rubric.expression.value === "number");
              if (rubric && rubricHasScore) {
                if (typeof rubric.clarity.value === "number") clarity = rubric.clarity.value;
                if (typeof rubric.expression.value === "number")
                  expression = rubric.expression.value;
                metricsV2 = {
                  ...metricsV2,
                  clarity: {
                    value: rubric.clarity.value,
                    status: rubric.clarity.status,
                    motivo: rubric.clarity.motivo,
                    evaluated: rubric.clarity.evaluated,
                    attempted: rubric.clarity.attempted,
                    planned: plannedUserLines,
                    source: "gemini_rubrica",
                  },
                  expression: {
                    value: rubric.expression.value,
                    status: rubric.expression.status,
                    motivo: rubric.expression.motivo,
                    evaluated: rubric.expression.evaluated,
                    attempted: rubric.expression.attempted,
                    planned: plannedUserLines,
                    source: "gemini_rubrica",
                  },
                  rubricVersion: rubric.rubricVersion,
                  coveragePartial:
                    rubric.clarity.status === "muestra_parcial" ||
                    rubric.expression.status === "muestra_parcial" ||
                    rhythmV2.status === "muestra_parcial" ||
                    projectionV2.status === "muestra_parcial",
                };
                score = recomputeScore();
              } else if (interpMode === "rubrica") {
                metricsV2 = { ...metricsV2, interpretationMode: "rubrica" };
                score = recomputeScore();
              }
            } else {
              const dropReason =
                takeBlockRef.current ?? collected.dropReason ?? "no hubo tomas de audio válidas";
              interpretation = {
                disclaimer: INTERPRETATION_DISCLAIMER,
                notice: dropReason,
                source: "template",
                model: null,
                reason: dropReason,
                lines: [],
              };
              metricsV2 = { ...metricsV2, interpretationMode: "rubrica" };
            }
          } catch (error) {
            const failReason = error instanceof Error ? error.message : "no hay conexión";
            interpretation = {
              disclaimer: INTERPRETATION_DISCLAIMER,
              notice: failReason,
              source: "template",
              model: null,
              reason: failReason,
              lines: [],
            };
            metricsV2 = { ...metricsV2, interpretationMode: "rubrica" };
          }
        } else if (
          !isLectura &&
          profile?.terms_version === TERMS_VERSION &&
          profile.interpretation_audio_enabled !== false &&
          isOfflineMode()
        ) {
          interpretation = {
            disclaimer: INTERPRETATION_DISCLAIMER,
            notice: "no hay conexión",
            source: "template",
            model: null,
            reason: "no hay conexión",
            lines: [],
          };
        }

        if (metricsV2.clarity) {
          clarity = typeof metricsV2.clarity.value === "number" ? metricsV2.clarity.value : 0;
        }
        if (metricsV2.expression) {
          expression =
            typeof metricsV2.expression.value === "number" ? metricsV2.expression.value : 0;
        }
        if (typeof rhythmV2.value === "number") rhythm = rhythmV2.value;
        else if (rhythmV2.value == null && (analysisWaitTimedOut || isLectura)) rhythm = 0;
        if (typeof projectionV2.value === "number") projection = projectionV2.value;
        else if (projectionV2.value == null && (analysisWaitTimedOut || isLectura)) projection = 0;
        score = recomputeScore();
        memorization =
          typeof memorizationV2.value === "number" ? memorizationV2.value : memorization;
      }

      try {
        await awaitStep(
          "guardado del reporte",
          Promise.resolve().then(() => {
            saveLocalReport(
              {
                scriptTitle: setup?.script?.title ?? "Sin libreto",
                sceneTitle: setup?.scene?.title ?? "Sin escena",
                sceneLocation: setup?.scene?.location ?? setup?.scene?.description ?? null,
                characterName: reportCharacterName,
                mode,
                aiDifficulty: difficulty,
                startedAt: activeConfig?.startedAt ?? latest?.started_at ?? endedAt,
                endedAt,
                completedLines,
                totalLines: lines.length,
                skippedLines: skipped,
                repeatedLines: repeated,
                memorization,
                clarity,
                expression,
                rhythm,
                projection,
                score,
                feedback,
                feedbackSource,
                feedbackModel,
                feedbackReason,
                metricsV2,
                lineNotes: [...lineNotesRef.current],
                sessionCast: activeConfig?.sessionCast ?? null,
                participants: participantsReports,
                interpretation,
              },
              {
                script: setup?.script ?? null,
                scene: setup?.scene ?? null,
                selectedCharacter,
                scriptId: activeConfig?.scriptId ?? setup?.script?.id ?? null,
                sceneId: activeConfig?.sceneId ?? setup?.scene?.id ?? null,
                characterId: selectedCharacterId,
              },
            );
            return true;
          }),
          5_000,
          false,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[Ensaya IA] finishRehearsal · guardado del reporte", error);
        if (/quota|almacenamiento|storage|QuotaExceeded/i.test(message)) {
          toast.error(message);
        } else {
          toast.error("No se pudo guardar el historial; el resumen se muestra igual.");
        }
      }

      if (activeConfig?.supabaseSessionId) {
        void updateRehearsalSession(activeConfig.supabaseSessionId, {
          status: "completed",
          ended_at: endedAt,
          completed_lines: completedLines,
          total_lines: lines.length,
          skipped_lines: skipped,
          repeated_lines: repeated,
          memorization_score: memorization,
          clarity_score: clarity,
          expression_score: expression,
          rhythm_score: rhythm,
          projection_score: projection,
          score,
          feedback_summary: feedback,
          teleprompter_status: "stopped",
          teleprompter_last_event:
            reason === "done" ? "Escena completada con voz del navegador." : "Ensayo finalizado.",
        }).catch((error) => {
          console.error("[Ensaya IA] finishRehearsal · sesión remota", error);
        });
      }

      sessionSuccess(
        reason === "done" ? "Ensayo guardado en tu historial." : "Ensayo finalizado y guardado.",
      );
      desktopNotice("Ensaya IA", "Tu ensayo quedó guardado en el historial.");
    } catch (error) {
      console.error("[Ensaya IA] finishRehearsal · error general", error);
      toast.error("Hubo un problema al cerrar el ensayo; se muestra el resumen con lo disponible.");
      try {
        // Respaldo mínimo para que /finalizado no quede vacío si el fallo fue a mitad de camino.
        saveLocalReport(
          {
            scriptTitle: setup?.script?.title ?? "Sin libreto",
            sceneTitle: setup?.scene?.title ?? "Sin escena",
            sceneLocation: setup?.scene?.location ?? setup?.scene?.description ?? null,
            characterName: selectedCharacter?.name ?? "Actor",
            mode,
            aiDifficulty: difficulty,
            startedAt: activeConfig?.startedAt ?? new Date().toISOString(),
            endedAt: new Date().toISOString(),
            completedLines: Math.min(lines.length, activeLineIndex),
            totalLines: lines.length,
            skippedLines: skippedRef.current,
            repeatedLines: repeatedRef.current,
            memorization: 0,
            clarity: 0,
            expression: 0,
            rhythm: 0,
            projection: 0,
            score: 0,
            feedback: "El ensayo se cerró con un error; revisa el desglose local.",
            feedbackSource: "local",
            lineNotes: [...lineNotesRef.current],
            sessionCast: activeConfig?.sessionCast ?? null,
            participants: null,
            interpretation: null,
          },
          {
            script: setup?.script ?? null,
            scene: setup?.scene ?? null,
            selectedCharacter,
            scriptId: activeConfig?.scriptId ?? setup?.script?.id ?? null,
            sceneId: activeConfig?.sceneId ?? setup?.scene?.id ?? null,
            characterId: selectedCharacterId,
          },
        );
      } catch (saveError) {
        console.error("[Ensaya IA] finishRehearsal · respaldo de guardado", saveError);
      }
    } finally {
      setClosingMessage(null);
      nav({ to: "/finalizado" });
    }
  };

  const advance = (opts?: { skipped?: boolean; score?: number }) => {
    if (advancingRef.current) return;
    advancingRef.current = true;
    stopListen();
    stopSpeaking();
    stopPlaybackAudio();
    setIsSpeaking(false);
    setTranscript("");
    // Con 2+ humanos el siguiente turno debe esperar «Listo»; no dejar micArmed del turno anterior.
    setMicArmed(false);
    failedLineIdRef.current = null;

    recordLineNote(currentLine, opts);

    if (opts?.skipped) skippedRef.current += 1;
    if (typeof opts?.score === "number") {
      scoresRef.current.push(opts.score);
      setLastScore(opts.score);
    }

    setActiveLineIndex((prev) => {
      if (prev >= lines.length - 1) {
        window.setTimeout(() => {
          void finishRehearsal("done");
        }, 50);
        return prev;
      }
      return prev + 1;
    });

    // El candado solo evita un doble avance en el mismo instante.
    // No debe impedir que el efecto lea la línea nueva: se suelta en el siguiente tick.
    window.setTimeout(() => {
      advancingRef.current = false;
    }, 0);
  };

  const applySpokenText = (text: string, fromTyping = false) => {
    if (isPausedRef.current || !currentLine) return false;
    const verdict = evaluateSpokenLine(text, currentLine.text, matchDifficulty);
    setTranscript(text);
    setLastScore(verdict.score);
    if (verdict.accepted) {
      setConnectionStatus(`Linea reconocida (${verdict.percent}%).`);
      sessionSuccess("Tu línea coincidió con el libreto");
      setTypedLine("");
      const line = currentLine;
      void (async () => {
        const blob = await stopTakeAndGetBlob();
        await persistTake(line, blob);
        advance({ score: verdict.score });
      })();
      return true;
    }
    // Solo intentos finales fallidos: el segundo fallo FINAL de la misma linea = repeticion.
    const attempt =
      lineNotesRef.current.filter((note) => note.lineId === currentLine.id && note.failed).length +
      1;
    if (failedLineIdRef.current === currentLine.id) {
      repeatedRef.current += 1;
      if (humanTurnLabel) {
        repeatedByParticipantRef.current[humanTurnLabel] =
          (repeatedByParticipantRef.current[humanTurnLabel] ?? 0) + 1;
      }
    } else {
      failedLineIdRef.current = currentLine.id;
    }
    recordLineNote(currentLine, {
      score: verdict.score,
      spoken: text,
      attempt,
      failed: true,
    });
    // Nuevo intento de la misma linea: limpia acumulado STT para comparar por separado.
    accumulatedFinalRef.current = "";
    listenRef.current?.reset();
    if (verdict.close || fromTyping) {
      setConnectionStatus(
        `Casi... ${verdict.percent}%. Sigue hablando o escribe las palabras clave.`,
      );
    }
    return false;
  };

  useEffect(() => {
    if (!isRehearsing || isPaused || !currentLine) return;

    // Modo lectura: TTS de todas las lineas, sin exigir microfono para avanzar.
    if (isLecturaMode) {
      const character = currentLine.character;
      const emotionHint =
        suggestEmotions && character?.base_emotion ? ` · emocion: ${character.base_emotion}` : "";
      setConnectionStatus(
        isMyTurn
          ? `Lectura: tu línea (${character?.name ?? "Tú"})${emotionHint}`
          : `Lectura: ${character?.name ?? "Voz"}${emotionHint}`,
      );
      setIsSpeaking(true);
      setIsListening(false);
      stopListen();

      let cancelled = false;
      const voice = resolveRehearsalVoice({
        preferredVoice,
        characterVoice: character?.voice,
        useProfileVoiceForAll,
      });
      void speakLine(currentLine.text, voice, {
        emotion: character?.base_emotion,
        applyEmotion: suggestEmotions,
      })
        .then(() => {
          if (cancelled) return;
          setIsSpeaking(false);
          // Lectura: avanzar sin puntuar memorizacion.
          advance();
        })
        .catch((error) => {
          if (cancelled || isSpeechCancelled(error)) return;
          setIsSpeaking(false);
          setConnectionStatus(error instanceof Error ? error.message : "No se pudo leer la línea.");
        });

      return () => {
        cancelled = true;
        setIsSpeaking(false);
        stopSpeaking();
        stopPlaybackAudio();
      };
    }

    if (isHumanTurn) {
      setIsSpeaking(false);
      stopSpeaking();
      if (!canUseSpeechRecognition()) {
        setConnectionStatus(
          "Este navegador no reconoce voz. Usa Chrome o Edge en una conexión segura (HTTPS), o avanza la línea a mano.",
        );
        return;
      }
      const passMicStatus =
        humanTurnLabel === "Tú"
          ? "Tu turno. Di la línea en voz alta."
          : `Turno de ${humanTurnLabel} (${currentCharacterName}). Pasa el micrófono.`;
      // Con 2+ humanos: esperar "Listo" antes de abrir micrófono y reconocimiento.
      if (multiHuman && !micArmed) {
        setConnectionStatus(passMicStatus);
        stopListen();
        setIsListening(false);
        return;
      }
      setConnectionStatus(passMicStatus);
      stopListen();
      void startTake(currentLine?.id);
      accumulatedFinalRef.current = "";
      const generation = listenGenerationRef.current;
      const expectedNormalized = normalizeSpeech(currentLine.text);
      const expectedWords = expectedNormalized.split(/\s+/).filter(Boolean);
      const isShortLine = expectedWords.length <= 2 || expectedNormalized.length <= 12;
      if (isShortLine) {
        shortLineHintTimerRef.current = window.setTimeout(() => {
          shortLineHintTimerRef.current = null;
          if (generation !== listenGenerationRef.current || isPausedRef.current) return;
          setConnectionStatus(
            "Línea muy corta: repítela un poco más fuerte o escríbela y pulsa Enter.",
          );
        }, 6000);
      }
      const clearShortLineHint = () => {
        if (shortLineHintTimerRef.current != null) {
          window.clearTimeout(shortLineHintTimerRef.current);
          shortLineHintTimerRef.current = null;
        }
      };
      const handle = listenForLine({
        onTranscript: (text, isFinal) => {
          if (generation !== listenGenerationRef.current || isPausedRef.current) return;
          clearShortLineHint();
          // Interinos: en líneas cortas Chrome a menudo no entrega final; evaluar tras pausa.
          if (!isFinal) {
            setTranscript(text);
            if (isShortLine && text.trim()) {
              interimTextRef.current = text;
              if (interimEvalTimerRef.current != null) {
                window.clearTimeout(interimEvalTimerRef.current);
              }
              interimEvalTimerRef.current = window.setTimeout(() => {
                interimEvalTimerRef.current = null;
                if (generation !== listenGenerationRef.current || isPausedRef.current) return;
                const attempt = interimTextRef.current.trim();
                if (!attempt) return;
                const verdict = evaluateSpokenLine(attempt, currentLine.text, matchDifficulty);
                // Solo avanza si acepta; un interino rechazado no cuenta como fallo/repetición.
                if (verdict.accepted) {
                  applySpokenText(attempt);
                }
              }, 900);
            }
            return;
          }
          // Final cancela el atajo de interinos; el flujo largo no cambia.
          if (interimEvalTimerRef.current != null) {
            window.clearTimeout(interimEvalTimerRef.current);
            interimEvalTimerRef.current = null;
          }
          interimTextRef.current = "";
          // Cuenta todo resultado final, también si luego no coincide con la línea.
          finalTranscriptCountRef.current += 1;
          // Acumula pedazos finales de la misma linea y evalua tras una pausa,
          // para no contar cada fragmento de una linea larga como repeticion.
          accumulatedFinalRef.current = text;
          setTranscript(text);
          if (finalEvalTimerRef.current != null) {
            window.clearTimeout(finalEvalTimerRef.current);
          }
          finalEvalTimerRef.current = window.setTimeout(() => {
            finalEvalTimerRef.current = null;
            if (generation !== listenGenerationRef.current || isPausedRef.current) return;
            const attempt = accumulatedFinalRef.current;
            // Reinicia antes de evaluar el siguiente intento de la misma linea.
            accumulatedFinalRef.current = "";
            listenRef.current?.reset();
            applySpokenText(attempt);
          }, 1200);
        },
        onError: (message) => {
          sttErrorRef.current = message;
          setConnectionStatus(message);
          toast.error(message, { id: "ensayo-microfono" });
        },
      });
      listenRef.current = handle;
      setIsListening(Boolean(handle));
      return () => {
        if (finalEvalTimerRef.current != null) {
          window.clearTimeout(finalEvalTimerRef.current);
          finalEvalTimerRef.current = null;
        }
        clearShortLineTimers();
        handle?.stop();
        setIsListening(false);
        stopTake();
      };
    }

    setMicArmed(false);
    const character = currentLine.character;
    // Solo remoto: toma del compañero. Individual / Lectura / presencial → siempre TTS (5a6cd47).
    const savedUrl = currentRemoteTakeUrl || undefined;
    const emotionHint =
      suggestEmotions && character?.base_emotion ? ` · emocion: ${character.base_emotion}` : "";
    setConnectionStatus(
      savedUrl
        ? `${character?.name ?? "Actor"} (grabacion del grupo)${emotionHint}...`
        : `${character?.name ?? "Voz"} está leyendo su línea${emotionHint}...`,
    );
    setIsSpeaking(true);
    setIsListening(false);
    stopListen();

    let cancelled = false;
    const voice = resolveRehearsalVoice({
      preferredVoice,
      characterVoice: character?.voice,
      useProfileVoiceForAll,
    });
    const playback = savedUrl
      ? playAudioUrl(savedUrl)
      : speakLine(currentLine.text, voice, {
          emotion: character?.base_emotion,
          applyEmotion: suggestEmotions,
        });
    void playback
      .then(() => {
        if (cancelled) return;
        setIsSpeaking(false);
        // Lineas de IA / otros personajes: avanzar sin empujar score 1.
        advance();
      })
      .catch((error) => {
        if (cancelled || isSpeechCancelled(error)) return;
        setIsSpeaking(false);
        setConnectionStatus(
          error instanceof Error
            ? error.message
            : "No se pudo leer la línea con la voz del navegador.",
        );
      });

    return () => {
      cancelled = true;
      setIsSpeaking(false);
      stopSpeaking();
      stopPlaybackAudio();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isRehearsing,
    isPaused,
    activeLineIndex,
    currentLine?.id,
    isHumanTurn,
    humanTurnLabel,
    multiHuman,
    micArmed,
    isPresencial,
    isRemoto,
    isGrupoMode,
    isLecturaMode,
    preferredVoice,
    suggestEmotions,
    useProfileVoiceForAll,
    // Solo la URL de ESTA línea en remoto: si llega tarde, cancela TTS y reproduce la toma.
    currentRemoteTakeUrl,
  ]);

  useEffect(() => {
    setMicArmed(false);
  }, [activeLineIndex, currentLine?.id]);

  useEffect(() => {
    return () => {
      stopListenRef.current();
      stopSpeaking();
      stopPlaybackAudioRef.current();
    };
  }, []);

  const pauseRehearsal = () => {
    if (!isRehearsing || isPausedRef.current) return;
    isPausedRef.current = true;
    stopListen();
    stopSpeaking();
    stopPlaybackAudio();
    setIsSpeaking(false);
    setIsListening(false);
    setIsPaused(true);
    setConnectionStatus("En pausa");
  };

  const resumeRehearsal = () => {
    if (!isRehearsing || !isPausedRef.current) return;
    isPausedRef.current = false;
    setIsPaused(false);
  };

  const pauseRehearsalRef = useRef(pauseRehearsal);
  const resumeRehearsalRef = useRef(resumeRehearsal);
  pauseRehearsalRef.current = pauseRehearsal;
  resumeRehearsalRef.current = resumeRehearsal;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== " " && event.code !== "Space") return;
      if (event.repeat || confirmFinish) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) {
          return;
        }
      }
      if (!isRehearsing) return;
      event.preventDefault();
      if (isPausedRef.current) resumeRehearsalRef.current();
      else pauseRehearsalRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmFinish, isRehearsing]);

  const handleToggleRecording = () => {
    if (isRehearsing) {
      if (isPaused) resumeRehearsal();
      else pauseRehearsal();
      return;
    }

    clearTakeRegistry();
    scoresRef.current = [];
    finalTranscriptCountRef.current = 0;
    sttErrorRef.current = null;
    skippedRef.current = 0;
    repeatedRef.current = 0;
    repeatedByParticipantRef.current = {};
    lineNotesRef.current = [];
    failedLineIdRef.current = null;
    setMicArmed(false);

    if (isLecturaMode) {
      if (typeof window !== "undefined") {
        window.speechSynthesis.getVoices();
      }
      isPausedRef.current = false;
      setIsPaused(false);
      setIsRehearsing(true);
      setConnectionStatus("Lectura iniciada. Se leen todas las líneas en voz alta.");
      sessionSuccess("Modo lectura: sin micrófono para avanzar.");
      return;
    }

    if (!speechOk) {
      toast.error(speechBrowserHint());
    }

    if (typeof window !== "undefined") {
      window.speechSynthesis.getVoices();
    }
    isPausedRef.current = false;
    setIsPaused(false);
    setIsRehearsing(true);
    setConnectionStatus("Ensayo iniciado. Los demás papeles se leen con la voz del navegador.");
    sessionSuccess("Ensayo iniciado. Los demás papeles se leen con la voz de tu navegador.");
  };

  const handleSkipForward = () => {
    if (activeLineIndex >= lines.length - 1) {
      recordLineNote(currentLine, { skipped: isHumanTurn && !isLecturaMode });
      if (isHumanTurn && !isLecturaMode) skippedRef.current += 1;
      void finishRehearsal("done");
      return;
    }
    advance({ skipped: isHumanTurn && !isLecturaMode });
  };

  const handleSkipBackward = () => {
    stopListen();
    stopSpeaking();
    stopPlaybackAudio();
    setIsSpeaking(false);
    setTranscript("");
    setMicArmed(false);
    failedLineIdRef.current = null;
    const prevIndex = Math.max(0, activeLineIndex - 1);
    const target = lines[prevIndex];
    // No contar repetición al retroceder desde una línea de la voz.
    if (isHumanTurn) {
      repeatedRef.current += 1;
      if (humanTurnLabel) {
        repeatedByParticipantRef.current[humanTurnLabel] =
          (repeatedByParticipantRef.current[humanTurnLabel] ?? 0) + 1;
      }
    }
    if (target?.character_id && humanCharacterIds.has(target.character_id)) {
      const hadAccepted = lineNotesRef.current.some(
        (note) =>
          note.lineId === target.id &&
          typeof note.score === "number" &&
          !note.failed &&
          !note.skipped &&
          !note.unreached,
      );
      lineNotesRef.current = lineNotesRef.current.filter((note) => note.lineId !== target.id);
      if (hadAccepted && scoresRef.current.length > 0) {
        scoresRef.current.pop();
      }
    }
    setActiveLineIndex(prevIndex);
  };

  const handleReset = () => {
    isPausedRef.current = false;
    stopListen();
    stopSpeaking();
    stopPlaybackAudio();
    clearTakeRegistry();
    scoresRef.current = [];
    finalTranscriptCountRef.current = 0;
    sttErrorRef.current = null;
    skippedRef.current = 0;
    repeatedRef.current = 0;
    repeatedByParticipantRef.current = {};
    lineNotesRef.current = [];
    failedLineIdRef.current = null;
    setMicArmed(false);
    if (isPresencial) setGroupAudioUrls({});
    setActiveLineIndex(0);
    setTranscript("");
    setTypedLine("");
    setLastScore(null);
    setIsRehearsing(false);
    setIsPaused(false);
    setIsSpeaking(false);
    setConnectionStatus("Escena reiniciada. Pulsa el micrófono para volver a empezar.");
  };

  const submitTypedLine = () => {
    if (!isRehearsing || isPaused || !isHumanTurn || !currentLine || isLecturaMode) return;
    const text = typedLine.trim();
    if (!text) return;
    applySpokenText(text, true);
  };

  return (
    <AppShell>
      <TopBar
        back={{ to: "/", label: "Modo ensayo", className: "text-brand hover:text-primary" }}
      />
      {closingMessage ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-background/80 px-6">
          <p className="rounded-xl border border-border/60 bg-card px-5 py-4 text-sm">
            {closingMessage}
          </p>
        </div>
      ) : null}
      <AlertDialog open={confirmFinish} onOpenChange={setConfirmFinish}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Finalizar el ensayo?</AlertDialogTitle>
            <AlertDialogDescription>Se guardará tu avance hasta esta línea.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:opacity-90"
              onClick={() => void finishRehearsal("manual")}
            >
              Finalizar ensayo
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {loading && (
        <div className="bg-card border border-border/60 rounded-xl p-4 mb-5 text-sm text-muted-foreground">
          Cargando escena...
        </div>
      )}

      {!speechOk && !isLecturaMode && (
        <div className="bg-card border border-primary/40 rounded-xl p-4 mb-5 text-sm text-muted-foreground">
          Para voz y micrófono, usa Chrome o Edge en una conexión segura (HTTPS). Puedes avanzar
          líneas a mano si el reconocimiento no está disponible.
        </div>
      )}

      <div className="bg-card border border-border/60 rounded-xl p-4 flex flex-wrap items-center gap-6 mb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-display text-lg">{setup?.script?.title ?? "Sin libreto"}</span>
            <span className="text-xs px-2 py-0.5 rounded-full border border-primary/40 text-primary">
              {setup?.scene?.title ?? "Sin escena"}
            </span>
          </div>
          <div className="text-xs text-muted-foreground mt-0.5">
            {setup?.scene?.location ?? setup?.scene?.description ?? "Escena lista para ensayar"}
          </div>
          {isRemoto && remotoTomaStats ? (
            <p className="text-xs text-primary mt-1.5 inline-flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 shrink-0" />
              {remotoTomaStats.utiles > 0
                ? `Usando ${remotoTomaStats.utiles} grabaciones del grupo`
                : remotoTomaStats.propias > 0
                  ? `Tienes ${remotoTomaStats.propias} tomas de tu personaje; se usarán cuando un compañero ensaye otro papel.`
                  : "Aún no hay grabaciones del grupo para este libreto."}
            </p>
          ) : null}
        </div>
        <div className="flex items-start gap-2 ml-auto sm:ml-0">
          <Crown className="w-5 h-5 text-primary mt-0.5" />
          <div>
            <div className="text-[10px] tracking-[0.2em] text-muted-foreground uppercase">
              Interpretas
            </div>
            <div className="text-sm space-y-0.5">
              {sessionRoles.length > 0 ? (
                sessionRoles.map((role) => {
                  const character = setup?.characters.find((item) => item.id === role.characterId);
                  return (
                    <div key={role.characterId}>
                      {role.label}
                      {character?.name ? ` (${character.name})` : ""}
                    </div>
                  );
                })
              ) : (
                <div>{selectedCharacter ? `${selectedCharacter.name} (Tú)` : "Sin personaje"}</div>
              )}
            </div>
          </div>
        </div>
        <div className="text-xs leading-relaxed">
          <div className="text-[10px] tracking-[0.2em] text-muted-foreground uppercase mb-0.5">
            Modo
          </div>
          <div>
            Realismo: <span className="text-primary">{difficultyLabel(difficulty)}</span>
          </div>
          <div>
            Ritmo: <span className="text-primary">{modeLabel(mode)}</span>
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!isLecturaMode ? (
            <button
              type="button"
              disabled={recordingReference || isRehearsing}
              onClick={() => {
                void (async () => {
                  if (!navigator.mediaDevices?.getUserMedia) {
                    toast.error("No hay micrófono disponible para la referencia.");
                    return;
                  }
                  setRecordingReference(true);
                  try {
                    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                    const track = stream.getAudioTracks()[0] ?? null;
                    const recorder = new MediaRecorder(stream);
                    const chunks: Blob[] = [];
                    recorder.ondataavailable = (event) => {
                      if (event.data.size) chunks.push(event.data);
                    };
                    const stopped = new Promise<Blob>((resolve) => {
                      recorder.onstop = () => {
                        stream.getTracks().forEach((t) => t.stop());
                        resolve(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
                      };
                    });
                    recorder.start();
                    toast.message("Di la frase de referencia (5–8 s)…");
                    await new Promise((r) => window.setTimeout(r, 6500));
                    if (recorder.state !== "inactive") recorder.stop();
                    const blob = await stopped;
                    const analyzed = await analyzeTakeBlob({
                      takeId: createTakeId("ref"),
                      lineId: "projection-reference",
                      blob,
                      track,
                    });
                    if (analyzed.analysis.nivelMedianaDbfs == null) {
                      toast.error("No se detectó voz en la referencia. Inténtalo de nuevo.");
                      return;
                    }
                    saveProjectionReference({
                      nivelMedianaDbfs: analyzed.analysis.nivelMedianaDbfs,
                      capturedAt: new Date().toISOString(),
                      autoGainControl: analyzed.analysis.captureSettings?.autoGainControl ?? null,
                    });
                    setProjectionRefLabel(`${analyzed.analysis.nivelMedianaDbfs.toFixed(1)} dBFS`);
                    toast.success("Referencia de proyección guardada.");
                  } catch {
                    toast.error("No se pudo grabar la referencia de proyección.");
                  } finally {
                    setRecordingReference(false);
                  }
                })();
              }}
              className="inline-flex items-center gap-2 border border-border bg-surface rounded-lg px-3 py-2 text-xs hover:border-primary/40 disabled:opacity-60"
              title="Frase de referencia para Proyección (mismo micrófono y posición)"
            >
              <Mic className="w-3.5 h-3.5" />
              {recordingReference
                ? "Grabando referencia…"
                : projectionRefLabel
                  ? `Ref. ${projectionRefLabel}`
                  : "Grabar referencia"}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setConfirmFinish(true)}
            className="hidden md:inline-flex items-center gap-2 bg-destructive text-destructive-foreground rounded-lg px-3 py-2 text-sm hover:opacity-90"
          >
            <Square className="w-3.5 h-3.5 fill-current" /> Finalizar ensayo
          </button>
        </div>
      </div>

      {/* Móvil: encima de MobileNav (z-40) para que Finalizar no quede tapado. */}
      <div
        className="fixed inset-x-3 z-50 md:hidden"
        style={{ bottom: "calc(4.5rem + env(safe-area-inset-bottom))" }}
      >
        <button
          type="button"
          onClick={() => setConfirmFinish(true)}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-destructive px-4 py-3 text-sm font-medium text-destructive-foreground shadow-elevated"
        >
          <Square className="w-3.5 h-3.5 fill-current" /> Finalizar ensayo
        </button>
      </div>

      <div className="grid lg:grid-cols-[1fr_300px] gap-5 pb-20 md:pb-0">
        <div className="space-y-4">
          <LineCard
            title="Línea actual"
            line={currentLine}
            reparto={setup?.characters ?? []}
            roles={sessionRoles}
            active
            speaking={isSpeaking && !isHumanTurn}
          />
          <LineCard
            title="Siguiente línea"
            line={nextLine}
            reparto={setup?.characters ?? []}
            roles={sessionRoles}
          />
          <LineCard
            title="Después"
            line={afterLine}
            reparto={setup?.characters ?? []}
            roles={sessionRoles}
            faded
          />

          <div className="bg-card border border-border/60 rounded-xl p-4 mt-6 flex flex-wrap items-center justify-between gap-4">
            <div className="text-xs">
              <div
                className={`flex items-center gap-1.5 ${isPaused ? "text-foreground" : isListening ? "text-primary" : isSpeaking ? "text-foreground" : "text-muted-foreground"}`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isPaused
                      ? "bg-foreground"
                      : isListening
                        ? "bg-primary animate-pulse"
                        : isSpeaking
                          ? "bg-foreground"
                          : "bg-muted-foreground/50"
                  }`}
                />{" "}
                {isPaused
                  ? "En pausa"
                  : isSpeaking
                    ? "Voz del navegador"
                    : isListening
                      ? "Escuchando…"
                      : isRehearsing
                        ? "En silencio"
                        : "Listo"}
              </div>
              {isPaused ? (
                <p className="text-muted-foreground mt-1">
                  En pausa. La línea actual y el avance se conservan.
                </p>
              ) : isListening ? (
                <>
                  <MicLevelMeter stream={micStream} />
                  <p className="text-muted-foreground mt-1">
                    Te escucho. Tras un momento de silencio comparo la línea.
                  </p>
                </>
              ) : isRehearsing ? (
                <p className="text-muted-foreground mt-1">
                  El micrófono solo se abre en el turno de una persona. La voz del navegador lee los
                  demás papeles.
                </p>
              ) : (
                <p className="text-muted-foreground mt-1">
                  El botón redondo inicia o pausa el ensayo. Finalizar ensayo guarda el avance.
                </p>
              )}
              <div className="font-mono text-foreground mt-0.5">{connectionStatus}</div>
              {transcript && (
                <div className="text-muted-foreground mt-1">
                  Te escuche: "{transcript}"
                  {lastScore !== null ? ` · ${Math.round(lastScore * 100)}%` : ""}
                </div>
              )}
              {(isRehearsing && !isPaused && isHumanTurn && multiHuman && !micArmed) ||
              (lastTakeUrl && isRemoto) ? (
                <div className="mt-2 flex flex-col items-center gap-3">
                  {isRehearsing && !isPaused && isHumanTurn && multiHuman && !micArmed ? (
                    <button
                      type="button"
                      onClick={() => setMicArmed(true)}
                      className="inline-flex items-center gap-2 rounded-lg bg-primary-gradient px-3 py-2 text-xs font-medium text-primary-foreground shadow-glow"
                    >
                      <Mic className="w-3.5 h-3.5" /> Listo
                    </button>
                  ) : null}
                  {lastTakeUrl && isRemoto ? (
                    <button
                      type="button"
                      onClick={() => {
                        const audio = new Audio(lastTakeUrl);
                        void audio.play();
                      }}
                      className="text-xs text-primary hover:underline"
                    >
                      Reproducir última toma
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <ControlBtn icon={SkipBack} label="Retroceder línea" onClick={handleSkipBackward} />
              <button
                type="button"
                onClick={handleToggleRecording}
                aria-label={
                  !isRehearsing
                    ? isLecturaMode
                      ? "Iniciar lectura"
                      : "Iniciar ensayo con micrófono"
                    : isPaused
                      ? "Reanudar ensayo"
                      : "Pausar ensayo"
                }
                className="w-14 h-14 rounded-full grid place-items-center shadow-glow ring-4 ring-primary/20 bg-primary-gradient text-primary-foreground transition-all"
              >
                {!isRehearsing ? (
                  isLecturaMode ? (
                    <Play className="w-6 h-6 fill-current" />
                  ) : (
                    <Mic className="w-6 h-6" />
                  )
                ) : isPaused ? (
                  <Play className="w-6 h-6 fill-current" />
                ) : (
                  <Pause className="w-6 h-6 fill-current" />
                )}
              </button>
              <ControlBtn icon={SkipForward} label="Siguiente línea" onClick={handleSkipForward} />
              <ControlBtn icon={RotateCcw} label="Reiniciar" onClick={handleReset} />
              <button
                type="button"
                aria-label="Finalizar ensayo"
                onClick={() => setConfirmFinish(true)}
                className="hidden md:inline-flex items-center gap-2 bg-destructive text-destructive-foreground rounded-lg px-3 py-2 text-sm hover:opacity-90"
              >
                <Square className="w-3.5 h-3.5 fill-current" /> Finalizar ensayo
              </button>
            </div>
            {!isLecturaMode && (
              <div className="w-full">
                <label className="text-[10px] tracking-[0.2em] text-muted-foreground uppercase">
                  Micrófono o escribe tu línea
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    value={typedLine}
                    disabled={!isRehearsing || isPaused || !isHumanTurn}
                    onChange={(event) => setTypedLine(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        submitTypedLine();
                      }
                    }}
                    placeholder={
                      isRehearsing && isHumanTurn
                        ? "Di la línea o escríbela aquí y pulsa Enter"
                        : isRehearsing
                          ? "Espera el turno de una persona o usa siguiente línea"
                          : "Pulsa el botón redondo para empezar"
                    }
                    className="flex-1 bg-surface border border-input rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring disabled:opacity-50"
                  />
                  <button
                    type="button"
                    disabled={!isRehearsing || isPaused || !isHumanTurn || !typedLine.trim()}
                    onClick={submitTypedLine}
                    className="inline-flex items-center gap-2 border border-primary/40 text-primary rounded-lg px-3 py-2 text-sm disabled:opacity-50"
                  >
                    Enviar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <aside className="space-y-4">
          {setup?.scene?.description &&
            !setup.scene.description.startsWith("Escena creada al importar") && (
              <Card title="Anotación de la escena / Dirección">
                <p className="text-xs text-muted-foreground whitespace-pre-line leading-relaxed max-h-48 overflow-y-auto pr-1">
                  {setup.scene.description}
                </p>
              </Card>
            )}

          <Card title="Personajes en escena">
            <div className="space-y-3">
              {(setup?.characters ?? []).map((character) => {
                const label = roleLabelFor(character.id, sessionRoles);
                const isHuman = label !== "voz";
                return (
                  <CharRow
                    key={character.id}
                    icon={isHuman ? Crown : Drama}
                    name={`${character.name} (${label})`}
                    status={character.id === currentLine?.character_id ? "Activo" : "En espera"}
                    muted={isHuman}
                    playing={
                      isRehearsing && !isPaused && character.id === currentLine?.character_id
                    }
                  />
                );
              })}
            </div>
          </Card>

          <Card title="Voz y micrófono">
            <Quick
              label="Motor de voz"
              value={speechOk || isLecturaMode ? "Navegador" : "No disponible"}
            />
            <Quick
              label="Turno actual"
              value={
                isLecturaMode
                  ? "Lectura en voz alta"
                  : humanTurnLabel === "Tú"
                    ? "Tu turno"
                    : humanTurnLabel
                      ? `Turno de ${humanTurnLabel}`
                      : "Voz del navegador"
              }
            />
            <Quick
              label="Coincidencia"
              value={lastScore === null ? "—" : `${Math.round(lastScore * 100)}%`}
            />
            <div className="mt-3 rounded-lg border border-border/60 bg-surface p-3">
              <div className="text-[10px] tracking-[0.2em] text-muted-foreground uppercase mb-1">
                Estado
              </div>
              <p className="text-xs leading-relaxed text-foreground min-h-10">
                {isPaused
                  ? "En pausa. La línea actual y el avance se conservan."
                  : isLecturaMode
                    ? "Modo lectura: se reproducen todas las líneas con la voz del navegador."
                    : isSpeaking
                      ? nextAfterCurrent
                        ? nextAfterCurrent.kind === "human"
                          ? `Se está leyendo la línea. Cuando termine, turno de ${nextAfterCurrent.label} (${nextAfterCurrent.characterName}).`
                          : `Se está leyendo la línea. Cuando termine, sigue ${nextAfterCurrent.characterName} (voz).`
                        : "Se está leyendo la última línea de la escena."
                      : isListening
                        ? "Habla tu línea. El ensayo avanza cuando reconoce las palabras clave, aunque no sea literal."
                        : isHumanTurn && multiHuman && !micArmed
                          ? `Turno de ${humanTurnLabel} (${currentCharacterName}). Pasa el micrófono y pulsa Listo.`
                          : "Pulsa el micrófono para ensayar: los otros papeles se leen con la voz de tu navegador."}
              </p>
            </div>
          </Card>

          {!isPresencial && Object.keys(groupAudioUrls).length > 0 && (
            <Card title="Tomas guardadas">
              <div className="space-y-2">
                {lines
                  .filter((line) => groupAudioUrls[line.id])
                  .map((line) => (
                    <button
                      key={line.id}
                      type="button"
                      onClick={() => {
                        const url = groupAudioUrls[line.id];
                        if (!url) return;
                        const audio = new Audio(url);
                        void audio.play();
                      }}
                      className="w-full text-left text-xs rounded-lg border border-border/50 bg-surface px-3 py-2 hover:border-primary/40"
                    >
                      <span className="text-muted-foreground">
                        {line.character?.name ?? "Actor"}
                      </span>
                      <span className="block truncate text-foreground">{line.text}</span>
                    </button>
                  ))}
              </div>
            </Card>
          )}

          <Card title="Progreso de la escena">
            <div className="flex justify-between text-xs mb-2">
              <span className="text-muted-foreground">Lineas</span>
              <span>
                {completed} / {total}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-surface overflow-hidden">
              <div
                className="h-full bg-primary-gradient transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
          </Card>
        </aside>
      </div>
    </AppShell>
  );
}

function LineCard({
  title,
  line,
  reparto,
  roles,
  active,
  faded,
  speaking,
}: {
  title: string;
  line: ScriptLineWithCharacter | null;
  reparto: Parameters<typeof nombreDeHablantes>[1];
  roles: ReturnType<typeof rolesForSession>;
  active?: boolean;
  faded?: boolean;
  speaking?: boolean;
}) {
  const role = roleLabelFor(line?.character_id, roles);
  const tone = role === "Tú" ? "text-primary" : role === "voz" ? "text-success" : "text-foreground";

  return (
    <div>
      <p className="text-[10px] tracking-[0.25em] text-muted-foreground uppercase mb-2">{title}</p>
      <div
        className={`${active ? "border-2 border-primary bg-accent text-accent-foreground" : "border border-border bg-surface text-foreground"} ${
          faded ? "opacity-70" : ""
        } rounded-xl p-5 relative`}
      >
        {active && (
          <div className="absolute -left-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-primary text-primary-foreground grid place-items-center">
            <Play className="w-3 h-3 fill-current" />
          </div>
        )}
        {line ? (
          <>
            <div className="flex items-center gap-2 mb-2">
              <span className={`text-sm font-semibold ${tone}`}>
                {(nombreDeHablantes(line, reparto) || "Narrador").toLocaleUpperCase("es")} ({role})
              </span>
              <Wave active={Boolean(active && speaking)} />
              {!active && (
                <span className="ml-auto text-xs text-muted-foreground">
                  00:{String(line.duration_seconds).padStart(2, "0")}
                </span>
              )}
            </div>
            <p
              className="leading-relaxed"
              style={{
                fontFamily: '"Times New Roman", Times, serif',
                fontSize: "calc(1.125rem + 1pt)",
              }}
            >
              "{line.text}"
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            No hay línea registrada para esta posición.
          </p>
        )}
      </div>
    </div>
  );
}

function ControlBtn({
  icon: Icon,
  label,
  onClick,
  disabled,
}: {
  icon: typeof Mic;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="flex flex-col items-center gap-1 px-3 py-2 rounded-lg border border-input bg-surface hover:border-primary/40 hover:text-primary transition disabled:opacity-50 disabled:hover:border-input disabled:hover:text-inherit cursor-pointer"
    >
      <Icon className="w-4 h-4" />
      <span className="text-[10px] text-muted-foreground">{label}</span>
    </button>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-card border border-border/60 rounded-xl p-4">
      <p className="text-[10px] tracking-[0.25em] text-muted-foreground uppercase mb-3">{title}</p>
      {children}
    </div>
  );
}

function CharRow({
  icon: Icon,
  name,
  status,
  muted,
  playing,
}: {
  icon: typeof Crown;
  name: string;
  status: string;
  muted?: boolean;
  playing?: boolean;
}) {
  return (
    <div className="flex items-center gap-3">
      <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary grid place-items-center">
        <Icon className="w-4 h-4" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-sm">{name}</div>
        <div className="text-[10px] flex items-center gap-1.5 text-muted-foreground">
          {status} <Wave active={playing} />
        </div>
      </div>
      {muted ? (
        <MicOff className="w-4 h-4 text-muted-foreground" />
      ) : (
        <Volume2 className="w-4 h-4 text-primary" />
      )}
    </div>
  );
}

function Quick({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-1.5 text-xs border-b border-border/40 last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium text-right">{value}</span>
    </div>
  );
}

function difficultyLabel(value: number) {
  if (value < 33) return "Fácil";
  if (value < 66) return "Media";
  return "Alta";
}

function modeLabel(value: string) {
  if (value === "grupo") return "En grupo";
  if (value === "lectura") return "Lectura";
  return "Individual";
}
