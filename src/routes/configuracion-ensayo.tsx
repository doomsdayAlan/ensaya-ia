import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouterState } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  Bookmark,
  Play,
  ArrowRight,
  Plus,
  MoreVertical,
  User,
  Users,
  BookOpen,
  Info,
  Sparkles,
  Drama,
  FileText,
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { listBrowserVoiceNames } from "@/lib/rehearsal-ai";
import { VoiceSelect } from "@/components/VoiceSelect";
import { TopBar } from "@/components/TopBar";
import {
  addCharacterToScript,
  deleteCharacterFromScript,
  getPerfilUsuario,
  updatePerfilUsuario,
} from "@/lib/rehearsal-data";
import { loadScriptSetupSafe, loadScriptsSafe, startLocalRehearsal } from "@/lib/rehearsal-runtime";
import {
  assignParticipantToCharacter,
  isPresencialCast,
  roleLabelFor,
  rolesForSession,
  type SessionCastMember,
} from "@/lib/session-cast";
import {
  getGrupoParaScript,
  getRemotoTomaStats,
  isLibretoEnGrupo,
  isMiembroDelGrupo,
} from "@/lib/grupos-api";
import {
  characterIdsWithLinesInScript,
  getLocalScriptSetup,
  updateLocalCharacter,
} from "@/lib/local-library";
import { voiceDisplayName } from "@/lib/azure-voices";
import { idsDeHablantes } from "@/lib/script-line-speakers";
import {
  assignCharactersToHumans,
  computeConflictMatrixInMemory,
  type CastAssignmentResult,
} from "@/lib/ai/actor-assignment";

class VoiceSelectBoundary extends Component<
  { fallbackLabel: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <div>
          <p className="block text-[10px] leading-normal tracking-[0.15em] text-muted-foreground uppercase">
            Voz
          </p>
          <p className="mt-1 flex h-9 w-full items-center rounded-lg border border-input bg-surface px-2.5 text-xs text-foreground">
            {this.props.fallbackLabel}
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

const EMOTIONS = ["Neutral", "Alegre", "Triste", "Enojo", "Miedo", "Calma"] as const;

function CharacterVoiceEditor({
  name,
  voice,
  emotion,
  onSave,
}: {
  name: string;
  voice: string;
  emotion: string;
  onSave: (next: { name: string; voice: string; emotion: string }) => void;
}) {
  const [nextName, setNextName] = useState(name);
  const [nextEmotion, setNextEmotion] = useState(emotion);
  return (
    <form
      className="grid sm:grid-cols-[1fr_1fr_auto] gap-2 border border-border/60 rounded-lg p-3 bg-surface/40"
      onSubmit={(event) => {
        event.preventDefault();
        if (nextName.trim().length < 2) return;
        onSave({ name: nextName.trim(), voice, emotion: nextEmotion });
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <label className="text-xs text-muted-foreground">
        Nombre
        <input
          value={nextName}
          onChange={(event) => setNextName(event.target.value)}
          className="mt-1 w-full bg-surface border border-input rounded-lg px-2 py-1.5 text-sm text-foreground"
        />
      </label>
      <label className="text-xs text-muted-foreground">
        Emoción
        <select
          value={nextEmotion}
          onChange={(event) => setNextEmotion(event.target.value)}
          className="mt-1 w-full bg-surface border border-input rounded-lg px-2 py-1.5 text-sm text-foreground"
        >
          {EMOTIONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
          {!EMOTIONS.includes(nextEmotion as (typeof EMOTIONS)[number]) ? (
            <option value={nextEmotion}>{nextEmotion}</option>
          ) : null}
        </select>
      </label>
      <button
        type="submit"
        className="text-xs bg-primary-gradient text-primary-foreground rounded-lg px-3 py-1.5 self-end"
      >
        Guardar
      </button>
    </form>
  );
}

export const Route = createFileRoute("/configuracion-ensayo")({
  component: ConfigEnsayo,
});

const MODES = [
  {
    icon: User,
    value: "individual",
    label: "Individual",
    desc: "Ensaya tus líneas; los otros papeles se leen en voz alta.",
  },
  { icon: Users, value: "grupo", label: "En grupo", desc: "Con otros actores." },
  { icon: BookOpen, value: "lectura", label: "Lectura", desc: "Lectura sin actuación." },
] as const;

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-10 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent ${on ? "bg-primary" : "bg-input"}`}
    >
      <span
        className={`pointer-events-none absolute top-0.5 left-0.5 h-5 w-5 rounded-full shadow-sm transition-transform ${on ? "translate-x-4 bg-primary-foreground" : "translate-x-0 bg-foreground"}`}
      />
    </button>
  );
}

function readSearchParam(
  search: unknown,
  searchStr: string | undefined,
  key: string,
): string | undefined {
  if (typeof search === "string") {
    return (
      new URLSearchParams(search.startsWith("?") ? search : `?${search}`).get(key) ?? undefined
    );
  }
  if (search && typeof search === "object" && key in search) {
    const value = (search as Record<string, unknown>)[key];
    if (typeof value === "string" && value.length > 0) return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
  }
  if (typeof searchStr === "string") {
    return new URLSearchParams(searchStr).get(key) ?? undefined;
  }
  return undefined;
}

function ConfigEnsayo() {
  const nav = useNavigate();
  const searchParams = useRouterState({
    select: (state) => ({
      scriptId: readSearchParam(state.location.search, state.location.searchStr, "scriptId"),
      grupoId: readSearchParam(state.location.search, state.location.searchStr, "grupoId"),
      mode: readSearchParam(state.location.search, state.location.searchStr, "mode"),
      remoto: readSearchParam(state.location.search, state.location.searchStr, "remoto"),
    }),
  });
  const scriptIdFromSearch = searchParams.scriptId;
  const grupoIdFromSearch = searchParams.grupoId;
  const modeFromSearch = searchParams.mode;
  // TanStack puede serializar "1" como %221%22; aceptamos 1 / "1" / true.
  const remotoFromSearch = (() => {
    const raw = searchParams.remoto?.trim();
    if (!raw) return false;
    const unquoted = raw.replace(/^"+|"+$/g, "");
    return unquoted === "1" || unquoted === "true";
  })();
  const queryClient = useQueryClient();
  const [selectedScriptId, setSelectedScriptId] = useState(() => {
    if (!scriptIdFromSearch) return "";
    if (grupoIdFromSearch && !isLibretoEnGrupo(grupoIdFromSearch, scriptIdFromSearch)) return "";
    return scriptIdFromSearch;
  });
  const [selectedSceneId, setSelectedSceneId] = useState("");
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null);
  const [sessionCast, setSessionCast] = useState<SessionCastMember[] | null>(null);
  const [participants, setParticipants] = useState<string[]>(["", ""]);
  const [mode, setMode] = useState(modeFromSearch === "grupo" ? "grupo" : "individual");
  const [diff, setDiff] = useState(50);
  const [emo, setEmo] = useState(true);
  const [improv, setImprov] = useState(true);
  const [feedback, setFeedback] = useState(true);
  const [lockedGrupoId, setLockedGrupoId] = useState<string | null>(grupoIdFromSearch ?? null);
  const [useProfileVoiceForAll, setUseProfileVoiceForAll] = useState(false);
  const [addingCharacter, setAddingCharacter] = useState(false);
  const [newCharacterName, setNewCharacterName] = useState("");
  const [castModalOpen, setCastModalOpen] = useState(false);
  const [numPhysicalHumans, setNumPhysicalHumans] = useState(2);
  const [castResult, setCastResult] = useState<CastAssignmentResult | null>(null);
  const [browserVoices, setBrowserVoices] = useState<string[]>([]);
  const [preferredVoice, setPreferredVoice] = useState("");
  const [editingCharacterId, setEditingCharacterId] = useState<string | null>(null);
  const lastAppliedScriptIdFromSearchRef = useRef<string | undefined>(undefined);

  const { data: profileData } = useQuery({
    queryKey: ["perfil-usuario"],
    queryFn: getPerfilUsuario,
  });
  const currentUserId = profileData?.profile?.user_id ?? null;
  const { data: scripts = [], isLoading: scriptsLoading } = useQuery({
    queryKey: ["scripts", "catalog-v2"],
    queryFn: loadScriptsSafe,
    staleTime: 5_000,
  });
  const visibleScripts = useMemo(() => {
    const base = (scripts || []).filter((script) => {
      if (!script) return false;
      return (
        (currentUserId && script.user_id === currentUserId) ||
        script.is_public ||
        script.source_type === "seed"
      );
    });
    // Libreto preseleccionado desde un grupo: mostrarlo solo si pertenece a ese grupoId.
    if (scriptIdFromSearch && lockedGrupoId) {
      if (!isLibretoEnGrupo(lockedGrupoId, scriptIdFromSearch)) {
        return base;
      }
      const already = base.some((s) => s.id === scriptIdFromSearch);
      if (!already) {
        const fromCatalog = (scripts || []).find((s) => s?.id === scriptIdFromSearch);
        const fromLocal = getLocalScriptSetup(scriptIdFromSearch)?.script ?? null;
        const extra = fromCatalog ?? fromLocal ?? null;
        if (extra && extra.id === scriptIdFromSearch) return [extra, ...base];
      }
    }
    return base;
  }, [scripts, currentUserId, scriptIdFromSearch, lockedGrupoId]);
  const { data: setup, isLoading: setupLoading } = useQuery({
    queryKey: ["script-setup-v2", selectedScriptId, selectedSceneId],
    queryFn: () => loadScriptSetupSafe(selectedScriptId || undefined, selectedSceneId || undefined),
    enabled: selectedScriptId !== "",
  });

  /** Entrada «grupo a distancia» desde Grupos (remoto=1 + grupo válido). */
  const isRemotoEntrada = remotoFromSearch && Boolean(lockedGrupoId);

  function handleCalculateCast(actorsCount: number) {
    if (!setup?.scenes?.length || !setup?.lines?.length) {
      toast.error("No hay escenas ni líneas cargadas para calcular el reparto.");
      return;
    }
    const { characterStats, directDialogueMatrix } = computeConflictMatrixInMemory(
      setup.scenes.map((sc) => ({
        id: sc.id,
        lines: setup.lines
          .filter((l) => l.scene_id === sc.id)
          .map((l) => ({
            characterName: l.character?.name,
            text: l.text,
          })),
      })),
    );

    const res = assignCharactersToHumans(characterStats, directDialogueMatrix, actorsCount);
    setCastResult(res);
    setNumPhysicalHumans(actorsCount);
    setCastModalOpen(true);
  }

  useEffect(() => {
    const load = () => setBrowserVoices(listBrowserVoiceNames());
    load();
    const synth = window.speechSynthesis;
    synth?.addEventListener("voiceschanged", load);
    return () => synth?.removeEventListener("voiceschanged", load);
  }, []);

  useEffect(() => {
    if (!castModalOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCastModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [castModalOpen]);

  useEffect(() => {
    const profile = profileData?.profile;
    if (!profile) return;
    // Si venimos del detalle de grupo, no pisar modo grupo con el perfil.
    if (!(modeFromSearch === "grupo" || grupoIdFromSearch)) {
      setMode(profile.rehearsal_mode);
    }
    setDiff(profile.ai_difficulty);
    setEmo(profile.suggest_emotions);
    setImprov(profile.allow_improv);
    setFeedback(profile.feedback_enabled);
    if (profile.preferred_voice) setPreferredVoice(profile.preferred_voice);
  }, [profileData, modeFromSearch, grupoIdFromSearch]);

  useEffect(() => {
    if (modeFromSearch === "grupo" || remotoFromSearch) setMode("grupo");
    if (grupoIdFromSearch) setLockedGrupoId(grupoIdFromSearch);
  }, [modeFromSearch, grupoIdFromSearch, remotoFromSearch]);

  useEffect(() => {
    if (!isRemotoEntrada) return;
    setMode("grupo");
  }, [isRemotoEntrada]);

  useEffect(() => {
    if (scriptIdFromSearch) {
      // Solo aplicar el scriptId de la URL la primera vez o cuando cambie en la URL.
      if (lastAppliedScriptIdFromSearchRef.current === scriptIdFromSearch) return;
      // Con grupo en la URL, solo preseleccionar si el libreto pertenece a ese grupo.
      if (lockedGrupoId && !isLibretoEnGrupo(lockedGrupoId, scriptIdFromSearch)) {
        const fallback = visibleScripts[0]?.id;
        // No marcar como aplicado hasta poder elegir un respaldo (catálogo aún vacío).
        if (!fallback) return;
        lastAppliedScriptIdFromSearchRef.current = scriptIdFromSearch;
        setSelectedScriptId((cur) => (cur ? cur : fallback));
        return;
      }
      lastAppliedScriptIdFromSearchRef.current = scriptIdFromSearch;
      setSelectedScriptId(scriptIdFromSearch);
      return;
    }
    lastAppliedScriptIdFromSearchRef.current = undefined;
    if (!profileData || scriptsLoading) return;
    const owned = visibleScripts.filter(
      (script) => script.user_id === currentUserId && script.source_type !== "seed",
    );
    const pool = owned.length > 0 ? owned : visibleScripts;
    const active = pool.find((script) => script.is_active && script.source_type !== "seed");
    const latest = [...pool].sort((a, b) =>
      (b.updated_at ?? "").localeCompare(a.updated_at ?? ""),
    )[0];
    const pick = active ?? latest;
    if (!pick) return;
    // Respaldo automático solo si aún no hay libreto seleccionado.
    setSelectedScriptId((cur) => (cur ? cur : pick.id));
  }, [
    visibleScripts,
    scriptIdFromSearch,
    lockedGrupoId,
    profileData,
    currentUserId,
    scriptsLoading,
  ]);

  useEffect(() => {
    if (!setup?.scene) return;
    const sceneId = setup.scene.id;
    setSelectedSceneId((cur) => {
      const next = cur || sceneId;
      return cur === next ? cur : next;
    });
  }, [setup?.scene]);

  useEffect(() => {
    setSessionCast(null);
    setParticipants(["", ""]);
    setSelectedCharacterId((cur) => (cur === null ? cur : null));
  }, [setup?.script?.id]);

  useEffect(() => {
    const characters = setup?.characters;
    if (!characters?.length) {
      setSelectedCharacterId((cur) => (cur === null ? cur : null));
      return;
    }
    setSelectedCharacterId((cur) => {
      const next = cur && characters.some((char) => char?.id === cur) ? cur : null;
      return cur === next ? cur : next;
    });
  }, [setup?.characters]);

  useEffect(() => {
    if (!grupoIdFromSearch || !scriptIdFromSearch) return;
    if (!isLibretoEnGrupo(grupoIdFromSearch, scriptIdFromSearch)) return;
    let cancelled = false;
    void (async () => {
      const member = await isMiembroDelGrupo(grupoIdFromSearch);
      if (cancelled) return;
      if (!member) {
        toast.error("No eres miembro de ese grupo. Se usará modo individual.");
        setMode("individual");
        setLockedGrupoId(null);
        return;
      }
      setMode("grupo");
      setLockedGrupoId(grupoIdFromSearch);
      const info = await getGrupoParaScript(scriptIdFromSearch, grupoIdFromSearch);
      if (cancelled) return;
      if (info?.personajeId) {
        const next = info.personajeId;
        setSelectedCharacterId((cur) => (cur === next ? cur : next));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [grupoIdFromSearch, scriptIdFromSearch]);

  useEffect(() => {
    if (mode !== "grupo" || !selectedScriptId) return;
    let cancelled = false;
    void getGrupoParaScript(selectedScriptId, lockedGrupoId).then((info) => {
      if (cancelled || !info?.personajeId) return;
      const next = info.personajeId;
      setSelectedCharacterId((cur) => (cur === next ? cur : next));
    });
    return () => {
      cancelled = true;
    };
  }, [mode, selectedScriptId, lockedGrupoId]);

  const saveTemplate = useMutation({
    mutationFn: () =>
      updatePerfilUsuario({
        rehearsal_mode: mode,
        ai_difficulty: diff,
        suggest_emotions: emo,
        allow_improv: improv,
        feedback_enabled: feedback,
        preferred_voice: preferredVoice,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["perfil-usuario"] });
      toast.success("Plantilla guardada en tu perfil");
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "No se pudo guardar"),
  });

  const selectedCatalogScript = visibleScripts.find((script) => script.id === selectedScriptId);
  const canAddCharacter = Boolean(
    currentUserId &&
    selectedCatalogScript &&
    selectedCatalogScript.user_id === currentUserId &&
    selectedScriptId.startsWith("local-"),
  );

  const addCharacter = useMutation({
    mutationFn: () => addCharacterToScript(selectedScriptId, newCharacterName),
    onSuccess: (character) => {
      queryClient.invalidateQueries({ queryKey: ["script-setup-v2"] });
      queryClient.invalidateQueries({ queryKey: ["script-details"] });
      queryClient.invalidateQueries({ queryKey: ["scripts"] });
      setSelectedCharacterId(character.id);
      setNewCharacterName("");
      setAddingCharacter(false);
      toast.success(`${character.name} se agrego al libreto.`);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "No se pudo agregar el personaje"),
  });

  const deleteCharacter = useMutation({
    mutationFn: (input: { characterId: string; name: string }) =>
      deleteCharacterFromScript(selectedScriptId, input.characterId),
    onSuccess: (_removed, input) => {
      queryClient.invalidateQueries({ queryKey: ["script-setup-v2"] });
      queryClient.invalidateQueries({ queryKey: ["script-details"] });
      queryClient.invalidateQueries({ queryKey: ["scripts"] });
      setSelectedCharacterId((cur) => (cur === input.characterId ? null : cur));
      setEditingCharacterId((cur) => (cur === input.characterId ? null : cur));
      setSessionCast((current) => assignParticipantToCharacter(current, input.characterId, null));
      toast.success(`${input.name} se eliminó del libreto.`);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "No se pudo eliminar el personaje"),
  });

  // Recalcular tras mutaciones del elenco (la librería local ya está actualizada).
  const characterIdsWithLines = useMemo(() => {
    void setup?.characters;
    return selectedScriptId && canAddCharacter
      ? characterIdsWithLinesInScript(selectedScriptId)
      : new Set<string>();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setup.characters dispara el recálculo tras add/delete
  }, [selectedScriptId, canAddCharacter, setup?.characters]);

  const startRehearsal = useMutation({
    mutationFn: async () => {
      if (!setup?.script || !setup.scene) {
        throw new Error("Selecciona un libreto y una escena.");
      }
      if (!setup.lines?.length) {
        throw new Error("La escena seleccionada no tiene líneas para sincronizar.");
      }
      // Solo en grupo presencial se usa el reparto multi-persona; remoto = a lo sumo la persona local.
      const remoto = isRemotoEntrada;
      const presencial = !remoto && mode === "grupo" && isPresencialCast(sessionCast);
      const activeSessionCast = remoto ? null : mode === "grupo" ? sessionCast : null;
      const firstCastId = activeSessionCast?.[0]?.characterId ?? null;
      let characterId = selectedCharacter?.id ?? firstCastId;
      if (!characterId) {
        throw new Error(
          remoto || mode !== "grupo"
            ? "Selecciona el personaje que interpretas."
            : "Asigna al menos un personaje a una persona presente.",
        );
      }

      let grupoId: string | null = lockedGrupoId;
      if (remoto) {
        if (!lockedGrupoId) {
          throw new Error("Grupo a distancia: falta el grupo.");
        }
        const member = await isMiembroDelGrupo(lockedGrupoId);
        if (!member) {
          throw new Error("No eres miembro de ese grupo.");
        }
        grupoId = lockedGrupoId;
      } else if (mode === "grupo" && !presencial) {
        // Elenco presencial (2+ humanos): no exige grupo. Remoto/grupo a distancia no entra aquí.
        if (lockedGrupoId) {
          const member = await isMiembroDelGrupo(lockedGrupoId);
          if (!member) {
            throw new Error("No eres miembro de ese grupo.");
          }
        }
        const grupoInfo = await getGrupoParaScript(setup.script.id, lockedGrupoId);
        if (lockedGrupoId) {
          grupoId = lockedGrupoId;
        } else if (grupoInfo?.grupoId) {
          grupoId = grupoInfo.grupoId;
        }
        if (!grupoId) {
          throw new Error(
            "Modo grupo: anade este libreto a un grupo y asigna tu personaje en Grupos.",
          );
        }
        if (grupoInfo?.personajeId) characterId = grupoInfo.personajeId;
      }

      const remotoSessionCast: SessionCastMember[] | null = remoto
        ? [
            {
              characterId,
              participantName: "Tú",
              actorType: "Tú",
            },
          ]
        : activeSessionCast;

      return startLocalRehearsal({
        scriptId: setup.script.id,
        sceneId: setup.scene.id,
        selectedCharacterId: characterId,
        mode: remoto ? "grupo" : mode,
        aiDifficulty: diff,
        suggestEmotions: emo,
        allowImprov: improv,
        feedbackEnabled: feedback,
        totalLines: setup.lines.length,
        source: setup.script.id.startsWith("00000000-0000-4000-8000") ? "demo" : "supabase",
        // Remoto: grupoId NUNCA null. Presencial: no asociar grupo.
        grupoId: remoto ? grupoId : presencial ? null : grupoId,
        remoto,
        useProfileVoiceForAll,
        sessionCast: remotoSessionCast,
      });
    },
    onSuccess: (active) => {
      queryClient.invalidateQueries({ queryKey: ["recent-rehearsals"] });
      toast.success(
        active.remoto
          ? "Ensayo a distancia listo. Si el grupo tiene tomas, sustituyen la voz sintética."
          : active.supabaseSessionId
            ? "Ensayo listo. Los otros papeles se leerán con la voz del navegador."
            : "Ensayo local listo (sin cuenta). Los otros papeles se leerán con la voz del navegador.",
      );
      nav({ to: "/ensayo" });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "No se pudo iniciar"),
  });

  const selectedMode = MODES.find((item) => item.value === mode) ?? MODES[0];

  const selectedCharacter =
    setup?.characters?.find((character) => character?.id === selectedCharacterId) ?? null;
  const sceneHasNoLines =
    !setupLoading && Boolean(setup?.script && setup?.scene) && (setup?.lines?.length ?? 0) === 0;
  const isGroupMode = mode === "grupo";
  /** Grupo presencial en un dispositivo: participantes + reparto. Remoto no usa ese bloque. */
  const isPresencialGroupUi = isGroupMode && !isRemotoEntrada;
  const namedParticipants = participants.map((name) => name.trim()).filter(Boolean);
  // En individual/lectura/remoto no contar el reparto presencial multi-persona.
  const effectiveSessionCast = isPresencialGroupUi ? sessionCast : null;

  const { data: remotoTomaStats } = useQuery({
    queryKey: ["remoto-toma-stats", lockedGrupoId, selectedScriptId, selectedCharacterId],
    queryFn: () => getRemotoTomaStats(selectedScriptId, lockedGrupoId!, selectedCharacterId),
    enabled: isRemotoEntrada && Boolean(lockedGrupoId && selectedScriptId),
  });
  const sessionRoles = useMemo(
    () =>
      rolesForSession({
        selectedCharacterId,
        sessionCast: effectiveSessionCast,
      }),
    [selectedCharacterId, effectiveSessionCast],
  );
  const humanAssignedCount = sessionRoles.length;
  const canStartRehearsal = humanAssignedCount >= 1 && !sceneHasNoLines && !setupLoading;

  // Conteos de la escena seleccionada (misma regla de palabras que Reparto inteligente / actor-assignment).
  const characterSceneStats = useMemo(() => {
    const byId = new Map<string, { words: number; lines: number }>();
    const characters = (setup?.characters || []).filter(Boolean);
    const nameToId = new Map(
      characters
        .map((character) => {
          const key = character.name?.trim().toUpperCase();
          return key ? ([key, character.id] as const) : null;
        })
        .filter((entry): entry is readonly [string, string] => Boolean(entry)),
    );

    for (const line of setup?.lines ?? []) {
      const byCharacterId =
        line.character_id && characters.some((character) => character.id === line.character_id)
          ? line.character_id
          : null;
      const byName = line.character?.name?.trim().toUpperCase();
      const individual = byCharacterId ?? (byName ? (nameToId.get(byName) ?? null) : null);
      const hablantes = line.speaker_ids?.length
        ? idsDeHablantes(line).filter((id) => characters.some((character) => character.id === id))
        : individual
          ? [individual]
          : [];
      const words = line.text.trim().split(/\s+/).filter(Boolean).length;
      for (const characterId of hablantes) {
        const current = byId.get(characterId) ?? { words: 0, lines: 0 };
        current.words += words;
        current.lines += 1;
        byId.set(characterId, current);
      }
    }
    return byId;
  }, [setup?.characters, setup?.lines]);

  return (
    <AppShell>
      <TopBar />
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="font-display text-4xl">Configuración de ensayo</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {isRemotoEntrada
              ? "Grupo a distancia: ensayas tu papel; si el grupo tiene tomas, esas grabaciones sustituyen la voz sintética de esos personajes."
              : "Elige libreto, personaje y arranca el ensayo. Los demás papeles se leen con la voz de tu navegador."}
          </p>
          {isRemotoEntrada && remotoTomaStats ? (
            <p className="text-xs text-primary mt-2 inline-flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 shrink-0" />
              {remotoTomaStats.utiles > 0
                ? `Usando ${remotoTomaStats.utiles} grabaciones del grupo`
                : remotoTomaStats.propias > 0
                  ? `Tienes ${remotoTomaStats.propias} tomas de tu personaje; se usarán cuando un compañero ensaye otro papel.`
                  : "Aún no hay grabaciones del grupo para este libreto."}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => saveTemplate.mutate()}
            disabled={saveTemplate.isPending}
            className="inline-flex items-center gap-2 border border-border bg-surface rounded-lg px-4 py-2 text-sm hover:border-primary/40 disabled:opacity-60"
          >
            <Bookmark className="w-4 h-4" /> Guardar como plantilla
          </button>
          <button
            onClick={() => startRehearsal.mutate()}
            disabled={startRehearsal.isPending || !canStartRehearsal}
            className="inline-flex items-center gap-2 bg-primary-gradient text-primary-foreground rounded-lg px-5 py-2 text-sm font-medium shadow-glow disabled:opacity-60"
          >
            <Play className="w-4 h-4 fill-current" />{" "}
            {startRehearsal.isPending ? "Sincronizando..." : "Iniciar ensayo"}{" "}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-[1fr_320px] gap-6">
        <div className="space-y-5">
          <Section title="1. Libreto y escena">
            <div className="grid sm:grid-cols-2 gap-4">
              <SelectField
                label="Libreto"
                value={selectedScriptId}
                loading={scriptsLoading}
                options={visibleScripts.map((script) => ({
                  value: script.id,
                  label: script.title,
                  sub: script.author ?? "Autor desconocido",
                }))}
                onChange={(value) => {
                  setSelectedScriptId(value);
                  setSelectedSceneId("");
                  setSelectedCharacterId(null);
                  // Marca el scriptId como ya aplicado para no revertir la elección del usuario.
                  lastAppliedScriptIdFromSearchRef.current = value;
                  // La ruta no declara validateSearch; el reducer tipa search como never.
                  nav({
                    to: "/configuracion-ensayo",
                    search: {
                      ...(modeFromSearch ? { mode: modeFromSearch } : {}),
                      ...(grupoIdFromSearch || lockedGrupoId
                        ? { grupoId: grupoIdFromSearch ?? lockedGrupoId }
                        : {}),
                      ...(remotoFromSearch ? { remoto: "1" } : {}),
                      scriptId: value,
                    } as never,
                    replace: true,
                  });
                }}
              />
              <SelectField
                label="Escena"
                value={selectedSceneId || setup?.scene?.id || ""}
                loading={setupLoading}
                options={(setup?.scenes || []).filter(Boolean).map((scene) => ({
                  value: scene.id,
                  label: scene.title,
                  sub: scene.description ?? scene.location ?? "",
                }))}
                onChange={setSelectedSceneId}
              />
            </div>

            {sceneHasNoLines ? (
              <p className="mt-3 text-[11px] text-muted-foreground">Esta escena no tiene líneas</p>
            ) : null}

            {setup?.scene?.description &&
              !setup.scene.description.startsWith("Escena creada al importar") && (
                <div className="mt-4 p-3.5 rounded-xl bg-primary/5 border border-primary/20 text-xs text-foreground/90 space-y-1.5 animate-in fade-in">
                  <div className="flex items-center gap-1.5 font-semibold text-primary text-[11px] uppercase tracking-wider">
                    <FileText className="w-3.5 h-3.5" />
                    Anotaciones de la escena / Intención dramática
                  </div>
                  <p className="leading-relaxed whitespace-pre-line text-muted-foreground text-xs max-h-48 overflow-y-auto pr-1">
                    {setup.scene.description}
                  </p>
                </div>
              )}
          </Section>

          <Section
            title="2. Personajes"
            subtitle="Selecciona quién interpretas y revisa las voces sintéticas."
            action={
              <div className="flex items-center gap-2">
                {isPresencialGroupUi ? (
                  <button
                    type="button"
                    onClick={() => {
                      const count = Math.max(2, namedParticipants.length || numPhysicalHumans);
                      handleCalculateCast(count);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs bg-primary/10 text-primary border border-primary/30 rounded-lg px-2.5 py-1.5 hover:bg-primary/20 transition"
                    title="Asignar múltiples personajes a personas presentes sin choques escénicos"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Reparto inteligente
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    if (!canAddCharacter) {
                      toast.error(
                        "Duplica el libreto en Libretos para agregar personajes a una copia tuya.",
                      );
                      return;
                    }
                    setAddingCharacter((open) => !open);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs bg-surface border border-border/80 rounded-lg px-2.5 py-1.5 hover:border-primary/40 transition"
                >
                  <Plus className="w-3.5 h-3.5" /> Agregar personaje
                </button>
              </div>
            }
          >
            <div className="mb-4 max-w-md">
              <VoiceSelect
                label="Voz del director / lector"
                value={preferredVoice}
                systemVoices={browserVoices}
                previewText="Hola, soy tu director, te daré retroalimentación al finalizar"
                onChange={(voice) => {
                  setPreferredVoice(voice);
                  void updatePerfilUsuario({ preferred_voice: voice }).then(() => {
                    void queryClient.invalidateQueries({ queryKey: ["perfil-usuario"] });
                  });
                }}
              />
            </div>
            {isPresencialGroupUi ? (
              <div className="mb-4 rounded-xl border border-border/60 bg-surface/50 p-4">
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div>
                    <p className="text-sm font-medium flex items-center gap-1.5">
                      <Users className="w-4 h-4 text-primary" /> Participantes
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Nombres reales de quienes ensayan en este dispositivo. Luego asigna cada
                      personaje a una persona o déjalo en Voz (IA).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setParticipants((prev) => [...prev, ""])}
                    className="inline-flex items-center gap-1 text-xs border border-border rounded-lg px-2.5 py-1.5 hover:border-primary/40 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" /> Añadir
                  </button>
                </div>
                <div className="space-y-2">
                  {participants.map((name, index) => (
                    <div key={`participant-${index}`} className="flex items-center gap-2">
                      <input
                        value={name}
                        onChange={(event) => {
                          const value = event.target.value;
                          setParticipants((prev) => {
                            const next = [...prev];
                            next[index] = value;
                            return next;
                          });
                          const previous = name.trim();
                          const nextName = value.trim();
                          if (previous && previous !== nextName) {
                            setSessionCast((current) => {
                              if (!current?.length) return current ?? null;
                              const updated = current.map((member) =>
                                member.participantName?.trim() === previous
                                  ? {
                                      ...member,
                                      participantName: nextName || previous,
                                      actorType: nextName || previous,
                                    }
                                  : member,
                              );
                              return nextName
                                ? updated
                                : updated.filter(
                                    (member) => member.participantName?.trim() !== previous,
                                  );
                            });
                          }
                        }}
                        placeholder={`Persona ${index + 1}`}
                        className="flex-1 bg-surface border border-input rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring"
                      />
                      {participants.length > 2 ? (
                        <button
                          type="button"
                          onClick={() => {
                            const removed = name.trim();
                            setParticipants((prev) => prev.filter((_, i) => i !== index));
                            if (removed) {
                              setSessionCast((current) => {
                                const next = (current ?? []).filter(
                                  (member) => member.participantName?.trim() !== removed,
                                );
                                return next.length ? next : null;
                              });
                            }
                          }}
                          className="p-2 rounded-lg text-muted-foreground hover:text-destructive"
                          aria-label="Quitar participante"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {isGroupMode && castModalOpen && castResult && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4 animate-in fade-in">
                <div className="w-full max-w-xl bg-surface border border-border rounded-2xl shadow-2xl p-6 relative">
                  <div className="flex items-start justify-between mb-4">
                    <div>
                      <h3 className="font-semibold text-lg text-foreground flex items-center gap-2">
                        <Sparkles className="w-5 h-5 text-primary" /> Reparto Inteligente de
                        Personajes
                      </h3>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Asigna matemáticamente {castResult.summary.totalCharacters} personajes a{" "}
                        {numPhysicalHumans} personas físicas sin que nadie hable consigo mismo.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCastModalOpen(false)}
                      className="p-1 rounded-lg text-muted-foreground hover:text-foreground"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center gap-2 mb-4 bg-surface p-2 rounded-xl border border-border/60">
                    <span className="text-xs font-medium text-muted-foreground pl-2">
                      Personas presentes:
                    </span>
                    <div className="flex items-center gap-1.5 ml-auto">
                      <button
                        type="button"
                        onClick={() => handleCalculateCast(Math.max(1, numPhysicalHumans - 1))}
                        className="px-2.5 py-1 rounded-lg text-xs border border-border/80 text-muted-foreground hover:text-foreground"
                      >
                        −
                      </button>
                      <span className="text-xs font-medium min-w-16 text-center">
                        {numPhysicalHumans} {numPhysicalHumans === 1 ? "persona" : "personas"}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCalculateCast(numPhysicalHumans + 1)}
                        className="px-2.5 py-1 rounded-lg text-xs border border-border/80 text-muted-foreground hover:text-foreground"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
                    {castResult.humanAssignments.map((human, index) => {
                      const personName =
                        namedParticipants[index] ||
                        participants[index]?.trim() ||
                        `Persona ${index + 1}`;
                      return (
                        <div
                          key={human.actorIndex}
                          className="p-3.5 rounded-xl border border-border/70 bg-surface/80 flex flex-col gap-2"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-foreground flex items-center gap-1.5">
                              <User className="w-3.5 h-3.5 text-primary" /> {personName}
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              {human.totalWords} palabras asignadas
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {human.assignedCharacters.map((charName) => (
                              <span
                                key={charName}
                                className="px-2 py-0.5 rounded text-[11px] font-medium border bg-primary/15 text-primary border-primary/30"
                              >
                                {charName}
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex justify-end gap-2.5 mt-5 pt-3 border-t border-border/60">
                    <button
                      type="button"
                      onClick={() => setCastModalOpen(false)}
                      className="px-4 py-2 text-xs font-medium border border-border rounded-lg text-muted-foreground hover:text-foreground"
                    >
                      Cerrar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!setup?.script) return;
                        const fallbackNames = new Set(
                          castResult.aiTtsFallbackCharacters.map((item) =>
                            item.character.toUpperCase(),
                          ),
                        );
                        const nextParticipants = castResult.humanAssignments.map((human, index) => {
                          const existing = namedParticipants[index] || participants[index]?.trim();
                          return existing || `Persona ${index + 1}`;
                        });
                        const members: SessionCastMember[] = [];
                        castResult.humanAssignments.forEach((human, index) => {
                          const personName = nextParticipants[index];
                          for (const name of human.assignedCharacters) {
                            if (fallbackNames.has(name.toUpperCase())) continue;
                            const character = setup.characters.find(
                              (item) => item.name.toUpperCase() === name.toUpperCase(),
                            );
                            if (character) {
                              members.push({
                                characterId: character.id,
                                participantName: personName,
                                actorType: personName,
                              });
                            }
                          }
                        });
                        setParticipants(
                          nextParticipants.length >= 2
                            ? nextParticipants
                            : [...nextParticipants, ""],
                        );
                        setSessionCast(members.length ? members : null);
                        if (members[0]) setSelectedCharacterId(members[0].characterId);
                        setCastModalOpen(false);
                        const labels = castResult.humanAssignments
                          .map((human, index) => {
                            const who = nextParticipants[index];
                            const kept = human.assignedCharacters.filter(
                              (name) => !fallbackNames.has(name.toUpperCase()),
                            );
                            return kept.length ? `${who}: ${kept.join(", ")}` : null;
                          })
                          .filter(Boolean)
                          .join(" · ");
                        toast.success(`Reparto aplicado. ${labels}`);
                      }}
                      className="px-4 py-2 text-xs font-medium bg-primary-gradient text-primary-foreground rounded-lg shadow-sm"
                    >
                      Aplicar reparto
                    </button>
                  </div>
                </div>
              </div>
            )}
            {addingCharacter && canAddCharacter && (
              <form
                className="flex flex-wrap gap-2 mb-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  addCharacter.mutate();
                }}
              >
                <input
                  value={newCharacterName}
                  onChange={(event) => setNewCharacterName(event.target.value)}
                  placeholder="Nombre del personaje"
                  className="flex-1 min-w-40 bg-surface border border-input rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring"
                />
                <button
                  type="submit"
                  disabled={addCharacter.isPending || newCharacterName.trim().length < 2}
                  className="inline-flex items-center gap-1.5 bg-primary-gradient text-primary-foreground rounded-lg px-3 py-2 text-xs font-medium disabled:opacity-60"
                >
                  {addCharacter.isPending ? "Agregando..." : "Guardar"}
                </button>
              </form>
            )}
            <div className="space-y-3">
              {(setup?.characters || []).filter(Boolean).map((character) => {
                const active = selectedCharacterId === character.id;
                const castMember = isPresencialGroupUi
                  ? sessionCast?.find((member) => member.characterId === character.id)
                  : undefined;
                const tag = isPresencialGroupUi
                  ? castMember
                    ? castMember.participantName?.trim() || roleLabelFor(character.id, sessionRoles)
                    : active && !sessionCast?.length
                      ? "Tú"
                      : "Voz"
                  : active
                    ? "Tú"
                    : "Voz";
                const assignedName = castMember?.participantName?.trim() || "";

                const chooseCharacter = () => {
                  // Elegir personaje no borra el reparto presencial (solo se usa en grupo).
                  setSelectedCharacterId((cur) => (cur === character.id ? cur : character.id));
                };

                return (
                  <div key={character.id} className="space-y-2">
                    <div
                      className={`w-full grid gap-2 sm:gap-3 items-start border rounded-lg p-3 text-left transition ${
                        isPresencialGroupUi
                          ? "grid-cols-[minmax(0,auto)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
                          : "grid-cols-[minmax(0,auto)_minmax(0,1fr)_minmax(0,1fr)_auto]"
                      } ${
                        active || Boolean(castMember)
                          ? "bg-primary/10 border-primary/50"
                          : "bg-surface/60 border-border/40 hover:border-primary/30"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={chooseCharacter}
                        className="flex max-w-[7.25rem] sm:max-w-none items-center gap-2 sm:gap-3 min-w-0 sm:min-w-[140px] self-start mt-[1.375rem] text-left"
                      >
                        <div className="w-8 h-8 sm:w-9 sm:h-9 shrink-0 rounded-full bg-primary/15 grid place-items-center text-primary text-sm font-semibold">
                          {character.name?.[0] || "?"}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm flex items-center gap-1.5 min-w-0">
                            <span className="truncate">{character.name}</span>
                            <span
                              className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded ${
                                tag !== "Voz"
                                  ? "bg-primary text-primary-foreground"
                                  : "bg-accent text-accent-foreground"
                              }`}
                            >
                              {tag}
                            </span>
                          </div>
                          <div className="text-xs text-muted-foreground truncate">
                            {formatCharacterSceneSubtitle(
                              character.role,
                              characterSceneStats.get(character.id),
                            )}
                          </div>
                        </div>
                      </button>
                      {isPresencialGroupUi ? (
                        <label className="block min-w-[120px]">
                          <span className="block text-[10px] leading-normal tracking-[0.15em] text-muted-foreground uppercase">
                            Interpreta
                          </span>
                          <select
                            value={assignedName}
                            onChange={(event) => {
                              const value = event.target.value;
                              setSessionCast((current) =>
                                assignParticipantToCharacter(current, character.id, value || null),
                              );
                              if (value) {
                                setSelectedCharacterId((cur) => cur ?? character.id);
                              }
                            }}
                            className="mt-1 h-9 w-full bg-surface border border-input rounded-lg px-2.5 text-xs text-foreground focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring"
                          >
                            <option value="">Voz (IA)</option>
                            {namedParticipants.map((person) => (
                              <option key={person} value={person}>
                                {person}
                              </option>
                            ))}
                            {assignedName && !namedParticipants.includes(assignedName) ? (
                              <option value={assignedName}>{assignedName}</option>
                            ) : null}
                          </select>
                        </label>
                      ) : null}
                      {tag !== "Voz" ? (
                        <MiniValue label="Voz" value={isGroupMode ? "Micrófono" : "Tu voz"} />
                      ) : (
                        <VoiceSelectBoundary fallbackLabel={voiceDisplayName(character.voice)}>
                          <VoiceSelect
                            label="Voz"
                            value={character.voice ?? ""}
                            systemVoices={browserVoices}
                            previewText={`Así suena la voz elegida para ${character.name}`}
                            onChange={(voice) => {
                              if (!setup?.script) return;
                              try {
                                updateLocalCharacter(setup.script.id, character.id, { voice });
                                void queryClient.invalidateQueries({
                                  queryKey: ["script-setup-v2"],
                                });
                              } catch (error) {
                                toast.error(
                                  error instanceof Error
                                    ? error.message
                                    : "No se pudo guardar la voz del personaje.",
                                );
                              }
                            }}
                          />
                        </VoiceSelectBoundary>
                      )}
                      <MiniValue label="Emoción base" value={character.base_emotion ?? "Neutral"} />
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label={`Acciones de ${character.name}`}
                            className="self-start mt-[1.375rem] p-1 text-muted-foreground"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onClick={() =>
                              setEditingCharacterId((current) =>
                                current === character.id ? null : character.id,
                              )
                            }
                          >
                            Editar
                          </DropdownMenuItem>
                          {canAddCharacter && !characterIdsWithLines.has(character.id) ? (
                            <DropdownMenuItem
                              className="text-destructive focus:text-destructive"
                              disabled={deleteCharacter.isPending}
                              onClick={() => {
                                const ok = window.confirm(
                                  `¿Eliminar a ${character.name} del libreto? No tiene líneas.`,
                                );
                                if (!ok) return;
                                deleteCharacter.mutate({
                                  characterId: character.id,
                                  name: character.name,
                                });
                              }}
                            >
                              Eliminar personaje
                            </DropdownMenuItem>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                    {editingCharacterId === character.id && setup?.script ? (
                      <CharacterVoiceEditor
                        name={character.name}
                        voice={character.voice ?? "Tu voz"}
                        emotion={character.base_emotion ?? "Neutral"}
                        onSave={(next) => {
                          const scriptId = setup.script?.id;
                          if (!scriptId) return;
                          try {
                            updateLocalCharacter(scriptId, character.id, {
                              name: next.name,
                              voice: next.voice,
                              base_emotion: next.emotion,
                            });
                            void queryClient.invalidateQueries({ queryKey: ["script-setup-v2"] });
                            setEditingCharacterId(null);
                          } catch (error) {
                            toast.error(
                              error instanceof Error
                                ? error.message
                                : "No se pudo guardar el personaje.",
                            );
                          }
                        }}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground text-center mt-3 inline-flex items-center gap-1.5 w-full justify-center">
              <Info className="w-3 h-3" /> Los personajes salen del libreto importado. Puedes
              editarlos o reasignarlos.
            </p>
          </Section>

          <div className="grid md:grid-cols-2 gap-5">
            <Section title="3. Dinamica del ensayo">
              <p className="text-xs text-muted-foreground mb-2">Modo de ensayo</p>
              {isRemotoEntrada ? (
                <p className="text-[11px] text-primary mb-2">
                  Grupo a distancia: el modo queda en «En grupo» y no se puede cambiar.
                </p>
              ) : null}
              <div className="grid grid-cols-3 gap-2 mb-5">
                {MODES.map((item) => {
                  const Icon = item.icon;
                  const active = mode === item.value;
                  const locked = isRemotoEntrada && item.value !== "grupo";
                  return (
                    <button
                      key={item.value}
                      type="button"
                      disabled={locked}
                      onClick={() => {
                        if (isRemotoEntrada) return;
                        setMode(item.value);
                        if (item.value !== "grupo") setCastModalOpen(false);
                      }}
                      className={`p-3 rounded-lg border text-left transition ${
                        active
                          ? "border-primary bg-primary/10 text-primary"
                          : locked
                            ? "border-border/40 bg-surface/40 text-muted-foreground opacity-50 cursor-not-allowed"
                            : "border-border bg-surface hover:border-primary/30"
                      }`}
                    >
                      <Icon className="w-4 h-4 mb-1.5" />
                      <div className="text-xs font-medium">{item.label}</div>
                      <div className="text-[10px] text-muted-foreground mt-0.5">{item.desc}</div>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground mb-2 inline-flex items-center gap-1">
                Exigencia al decir tu línea <Info className="w-3 h-3" />
              </p>
              <input
                type="range"
                min={0}
                max={100}
                value={diff}
                onChange={(e) => setDiff(+e.target.value)}
                className="w-full accent-primary"
              />
              <div className="flex justify-between text-[10px] text-muted-foreground mt-1">
                <span>Fácil</span>
                <span>Media</span>
                <span>Avanzada</span>
              </div>
            </Section>

            <Section title="4. Opciones de ensayo">
              <ToggleRow
                label="Mostrar emociones"
                desc="Mostrar la emoción indicada en cada línea y ajustar el tono de la voz sintética."
                on={emo}
                onChange={setEmo}
              />
              <ToggleRow
                label="Permitir variaciones"
                desc="Permitir pequeñas variaciones: la comparación acepta diferencias de palabras al decir tu línea."
                on={improv}
                onChange={setImprov}
              />
              <ToggleRow
                label="Notas al finalizar"
                desc="Notas del director generadas con un modelo de lenguaje (si está configurado) o con plantillas locales."
                on={feedback}
                onChange={setFeedback}
              />
              <ToggleRow
                label="Usar mi voz del perfil para todos"
                desc="Por defecto la voz del perfil es solo del director/lector; actívalo para que todos los personajes la usen."
                on={useProfileVoiceForAll}
                onChange={setUseProfileVoiceForAll}
              />
            </Section>
          </div>
        </div>

        <aside className="bg-card border border-border/60 rounded-xl p-5 h-fit sticky top-6">
          <p className="text-xs text-muted-foreground uppercase tracking-wider mb-2">
            Resumen del ensayo
          </p>
          <p className="text-[10px] tracking-[0.25em] text-muted-foreground mb-2">LIBRETO</p>
          <div className="flex items-center gap-3 mb-4 pb-4 border-b border-border/40">
            <div className="w-12 h-12 rounded-lg bg-stage border border-border grid place-items-center text-primary">
              <Drama className="w-5 h-5" />
            </div>
            <div>
              <div className="font-display">{setup?.script?.title ?? "Sin libreto"}</div>
              <div className="text-xs text-muted-foreground">
                {setup?.script?.author ?? "Autor desconocido"}
              </div>
            </div>
          </div>
          <p className="text-[10px] tracking-[0.25em] text-muted-foreground mb-1">ESCENA</p>
          <p className="text-sm mb-4">{setup?.scene?.title ?? "Sin escena"}</p>

          <p className="text-[10px] tracking-[0.25em] text-muted-foreground mb-2">
            PERSONAJES ({setup?.characters?.length ?? 0})
          </p>
          <div className="space-y-2 mb-4 max-h-64 overflow-y-auto pr-1">
            {(setup?.characters || []).filter(Boolean).map((character) => {
              const label = roleLabelFor(character.id, sessionRoles);
              const isHuman = label !== "voz";
              return (
                <div key={character.id} className="flex items-center gap-2 text-sm">
                  <div className="w-7 h-7 rounded-full bg-primary/15 text-primary text-xs grid place-items-center">
                    {character.name?.[0] || "?"}
                  </div>
                  <span className="flex-1">{character.name}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded ${
                      isHuman
                        ? "bg-primary text-primary-foreground"
                        : "bg-accent text-accent-foreground"
                    }`}
                  >
                    {isHuman ? label : "Voz"}
                  </span>
                </div>
              );
            })}
          </div>
          <button className="w-full text-xs text-primary border border-primary/30 rounded-md py-1.5 mb-5">
            {setup?.lines?.length ?? 0} líneas cargadas
          </button>

          <p className="text-[10px] tracking-[0.25em] text-muted-foreground mb-2">CONFIGURACIÓN</p>
          <dl className="text-xs space-y-1.5 mb-5">
            {[
              ["Modo de ensayo", selectedMode.label],
              [
                "Exigencia al decir tu línea",
                diff < 33 ? "Fácil" : diff < 66 ? "Media" : "Avanzada",
              ],
              ["Mostrar emociones", emo ? "Sí" : "No"],
              ["Permitir variaciones", improv ? "Sí" : "No"],
              ["Notas al finalizar", feedback ? "Sí" : "No"],
            ].map(([key, value]) => (
              <div key={key} className="flex justify-between gap-2">
                <dt className="text-muted-foreground">{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <div className="rounded-lg bg-primary/10 border border-primary/20 p-3 text-xs flex gap-2">
            <Sparkles className="w-4 h-4 text-primary shrink-0" />
            <div>
              <div className="text-primary">Listo para ensayar en este dispositivo.</div>
              <div className="text-muted-foreground">
                Tu micrófono y la voz del navegador. Las notas de director son opcionales.
              </div>
            </div>
          </div>
        </aside>
      </div>
    </AppShell>
  );
}

function Section({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-card border border-border/60 rounded-xl p-5">
      <div className="flex items-start justify-between mb-3">
        <div>
          <h3 className="font-medium">{title}</h3>
          {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

function SelectField({
  label,
  value,
  options,
  loading,
  onChange,
}: {
  label: string;
  value: string;
  loading: boolean;
  options: { value: string; label: string; sub?: string }[];
  onChange: (value: string) => void;
}) {
  const selected = options.find((option) => option.value === value);

  return (
    <div>
      <label className="text-[10px] tracking-[0.2em] text-muted-foreground uppercase">
        {label}
      </label>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full mt-1 bg-surface border border-input rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring"
      >
        {loading && <option value="">Cargando...</option>}
        {!loading && options.length === 0 && <option value="">Sin opciones</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {selected?.sub && <p className="text-xs text-muted-foreground mt-1">{selected.sub}</p>}
    </div>
  );
}

/** Roles del pipeline antiguo tipo "42 palabras (1 escenas)"; no se muestran como etiqueta. */
function isCountLikeRole(role: string): boolean {
  return /^\d+\s+palabras(\s*\(\d+\s+escenas?\))?$/i.test(role.trim());
}

function formatCharacterSceneSubtitle(
  role: string | null | undefined,
  stats: { words: number; lines: number } | undefined,
): string {
  if (!stats || stats.lines === 0) return "Sin líneas en esta escena";
  const roleText = role?.trim() ?? "";
  if (roleText && !isCountLikeRole(roleText)) {
    return `${roleText} · ${stats.words} palabras`;
  }
  return `${stats.words} palabras · ${stats.lines} líneas`;
}

function MiniValue({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon?: React.ReactNode;
}) {
  return (
    <div>
      <div className="text-[10px] leading-normal tracking-[0.15em] text-muted-foreground uppercase">
        {label}
      </div>
      <div className="mt-1 flex h-9 w-full items-center justify-between rounded-lg border border-input bg-surface px-2.5 text-xs text-foreground">
        <span className="flex items-center gap-1.5">
          {value} {icon}
        </span>
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  desc,
  on,
  onChange,
}: {
  label: string;
  desc: string;
  on: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5 border-b border-border/40 last:border-0">
      <div>
        <div className="text-sm">{label}</div>
        <div className="text-xs text-muted-foreground">{desc}</div>
      </div>
      <Toggle on={on} onChange={onChange} />
    </div>
  );
}
