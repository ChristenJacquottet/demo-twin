import { useEffect, useMemo, useRef, useState } from "react";
import type { Beat, DemoPack, RunStatus, UIFunction } from "@demo-twin/core";

interface BeatListProps {
  pack: DemoPack | null;
  status: RunStatus;
  currentBeatIndex: number;
  completedBeatIds: string[];
  onRunBeat: (beatId: string) => void;
  onJumpBeat: (beatIndex: number) => void;
  onEditBeatArg: (beatId: string, callIndex: number, argName: string, value: string) => void;
}

interface EditingState {
  beatId: string;
  callIndex: number;
  argName: string;
  draft: string;
}

interface SceneGroup {
  scene: string;
  items: { beat: Beat; index: number }[];
}

export function BeatList({
  pack,
  status,
  currentBeatIndex,
  completedBeatIds,
  onRunBeat,
  onJumpBeat,
  onEditBeatArg,
}: BeatListProps) {
  const [editing, setEditing] = useState<EditingState | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const armedCardRef = useRef<HTMLDivElement | null>(null);

  const beats = pack?.script.beats ?? [];
  const fnMap = useMemo(() => {
    const map = new Map<string, UIFunction>();
    for (const fn of pack?.functions ?? []) {
      map.set(fn.id, fn);
    }
    return map;
  }, [pack]);

  const sceneGroups = useMemo<SceneGroup[]>(() => {
    const groups: SceneGroup[] = [];
    for (let i = 0; i < beats.length; i += 1) {
      const beat = beats[i];
      const last = groups[groups.length - 1];
      if (!last || last.scene !== beat.scene) {
        groups.push({ scene: beat.scene, items: [{ beat, index: i }] });
      } else {
        last.items.push({ beat, index: i });
      }
    }
    return groups;
  }, [beats]);

  useEffect(() => {
    if (armedCardRef.current) {
      armedCardRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [currentBeatIndex]);

  const startEditing = (
    beatId: string,
    callIndex: number,
    argName: string,
    currentVal: string
  ) => {
    setEditing({ beatId, callIndex, argName, draft: currentVal });
  };

  const commitEdit = () => {
    if (!editing) return;
    onEditBeatArg(editing.beatId, editing.callIndex, editing.argName, editing.draft);
    const key = `${editing.beatId}:${editing.callIndex}:${editing.argName}`;
    setSavedKey(key);
    setEditing(null);
    window.setTimeout(() => {
      setSavedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const completedSet = useMemo(() => new Set(completedBeatIds), [completedBeatIds]);

  return (
    <section className="panel panel--beats" aria-label="Script and Beat Timeline">
      <div className="panel__header">
        <div className="panel__title-group">
          <h2 className="panel__title">Script &amp; Beats</h2>
          <span className="panel__badge">
            {completedBeatIds.length}/{beats.length} done
          </span>
        </div>
        <span className="panel__hint">Click arg to edit inline</span>
      </div>

      <div className="panel__scroll">
        {beats.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state__title">No script beats loaded</div>
            <p className="empty-state__desc">
              Start <code>@demo-twin/hub</code> with a generated <code>.demo-twin/</code> pack to
              load your scenes, triggers, and pre-baked payloads.
            </p>
          </div>
        ) : (
          sceneGroups.map((group) => (
            <div key={`${group.scene}_${group.items[0].index}`} className="scene-group">
              <div className="scene-group__header">
                <span className="scene-group__label">{group.scene}</span>
                <span className="scene-group__count">
                  {group.items.length} {group.items.length === 1 ? "beat" : "beats"}
                </span>
              </div>

              <div className="scene-group__list">
                {group.items.map(({ beat, index }) => {
                  const isArmed = index === currentBeatIndex && status !== "ended";
                  const isCompleted = completedSet.has(beat.id);
                  const isExecuting = isArmed && status === "executing";

                  return (
                    <div
                      key={beat.id}
                      ref={isArmed ? armedCardRef : null}
                      data-ui="beat-item"
                      data-beat-id={beat.id}
                      data-armed={isArmed ? "true" : "false"}
                      className={`beat-card ${
                        isExecuting
                          ? "beat-card--executing"
                          : isArmed
                            ? "beat-card--armed"
                            : isCompleted
                              ? "beat-card--done"
                              : ""
                      }`}
                    >
                      <div className="beat-card__top">
                        <div className="beat-card__id-row">
                          <span className="beat-card__index">
                            {isCompleted ? "✓" : `#${index + 1}`}
                          </span>
                          <span className="beat-card__title">{beat.title}</span>
                        </div>
                        <div className="beat-card__badges">
                          {isExecuting && (
                            <span className="tag tag--executing">RUNNING</span>
                          )}
                          {isArmed && !isExecuting && (
                            <span className="tag tag--armed">
                              {status === "held"
                                ? "HELD"
                                : status === "manual"
                                  ? "MANUAL"
                                  : "ARMED"}
                            </span>
                          )}
                          <span className={`tag tag--mode-${beat.triggerMode}`}>
                            {beat.triggerMode}
                          </span>
                        </div>
                      </div>

                      {beat.triggerPhrases.length > 0 && (
                        <div className="beat-card__triggers">
                          {beat.triggerPhrases.map((phrase) => (
                            <span key={phrase} className="trigger-chip">
                              “{phrase}”
                            </span>
                          ))}
                        </div>
                      )}

                      {beat.speakerNotes && (
                        <p className="beat-card__notes">{beat.speakerNotes}</p>
                      )}

                      {beat.functionCalls.length > 0 && (
                        <div className="beat-card__calls">
                          {beat.functionCalls.map((call, callIndex) => {
                            const fnDef = fnMap.get(call.functionId);
                            const argEntries: {
                              name: string;
                              value: string;
                              enumValues?: string[];
                            }[] = [];
                            const seen = new Set<string>();

                            for (const [k, v] of Object.entries(call.args ?? {})) {
                              seen.add(k);
                              const paramDef = fnDef?.parameters.find((p) => p.name === k);
                              argEntries.push({
                                name: k,
                                value: String(v),
                                enumValues: paramDef?.enumValues,
                              });
                            }
                            for (const param of fnDef?.parameters ?? []) {
                              if (!seen.has(param.name)) {
                                argEntries.push({
                                  name: param.name,
                                  value:
                                    param.defaultValue !== undefined
                                      ? String(param.defaultValue)
                                      : "",
                                  enumValues: param.enumValues,
                                });
                              }
                            }

                            return (
                              <div key={`${call.functionId}_${callIndex}`} className="call-box">
                                <div className="call-box__header">
                                  <code className="call-box__fn">{call.functionId}</code>
                                  {fnDef && (
                                    <span className="call-box__fn-name">{fnDef.name}</span>
                                  )}
                                </div>

                                {argEntries.length > 0 && (
                                  <div className="call-box__args">
                                    {argEntries.map((arg) => {
                                      const cellKey = `${beat.id}:${callIndex}:${arg.name}`;
                                      const isEditingThis =
                                        editing?.beatId === beat.id &&
                                        editing.callIndex === callIndex &&
                                        editing.argName === arg.name;

                                      return (
                                        <div key={arg.name} className="arg-row">
                                          <span className="arg-row__key">{arg.name}</span>
                                          {isEditingThis ? (
                                            <div className="arg-row__editor">
                                              {arg.enumValues && arg.enumValues.length > 0 ? (
                                                <select
                                                  className="inline-input"
                                                  value={editing.draft}
                                                  onChange={(e) =>
                                                    setEditing({
                                                      ...editing,
                                                      draft: e.target.value,
                                                    })
                                                  }
                                                  autoFocus
                                                >
                                                  {arg.enumValues.map((opt) => (
                                                    <option key={opt} value={opt}>
                                                      {opt}
                                                    </option>
                                                  ))}
                                                </select>
                                              ) : (
                                                <input
                                                  type="text"
                                                  className="inline-input"
                                                  value={editing.draft}
                                                  onChange={(e) =>
                                                    setEditing({
                                                      ...editing,
                                                      draft: e.target.value,
                                                    })
                                                  }
                                                  onKeyDown={(e) => {
                                                    if (e.key === "Enter") {
                                                      e.preventDefault();
                                                      commitEdit();
                                                    }
                                                  }}
                                                  autoFocus
                                                />
                                              )}
                                              <button
                                                type="button"
                                                className="mini-btn mini-btn--save"
                                                onClick={commitEdit}
                                              >
                                                Save
                                              </button>
                                              <button
                                                type="button"
                                                className="mini-btn mini-btn--ghost"
                                                onClick={() => setEditing(null)}
                                              >
                                                Cancel
                                              </button>
                                            </div>
                                          ) : (
                                            <button
                                              type="button"
                                              className="arg-row__val-btn"
                                              onClick={() =>
                                                startEditing(
                                                  beat.id,
                                                  callIndex,
                                                  arg.name,
                                                  arg.value
                                                )
                                              }
                                              title="Click to edit payload value live mid-demo"
                                            >
                                              <span className="arg-row__val">
                                                {arg.value || "<empty>"}
                                              </span>
                                              <span className="arg-row__edit-hint">
                                                {savedKey === cellKey ? "Saved ✓" : "Edit"}
                                              </span>
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="beat-card__actions">
                        <button
                          type="button"
                          data-ui="btn-run-beat" disabled={status==="executing"||status==="manual"||status==="held"}
                          className="mini-btn mini-btn--run"
                          onClick={() => onRunBeat(beat.id)}
                          title={`Execute "${beat.title}" now`}
                        >
                          ▶ Run
                        </button>
                        <button
                          type="button"
                          data-ui="btn-jump-beat"
                          className="mini-btn mini-btn--jump"
                          onClick={() => onJumpBeat(index)}
                          title={`Arm "${beat.title}" without executing yet`}
                        >
                          Jump
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
