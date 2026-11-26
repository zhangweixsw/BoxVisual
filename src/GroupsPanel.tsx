import { useEffect, useState } from "react";
import type { Project, Selection } from "./model";
import {
  groupLabels,
  groupGeometry,
  selectionMembers,
  uniqueMembers,
  memberKey,
  type GroupMember,
  type SelectionGroup,
} from "./groups";
export default function GroupsPanel({
  project,
  sheetId,
  selection,
  lineMembers,
  onChange,
  onHighlight,
  onFocus,
  onActivate,
  blocked,
}: {
  project: Project;
  sheetId: string;
  selection: Selection;
  lineMembers: GroupMember[];
  onChange: (groups: SelectionGroup[]) => boolean;
  onHighlight: (members: GroupMember[]) => void;
  onFocus: (member: GroupMember) => void;
  onActivate: (members: GroupMember[]) => void;
  blocked: boolean;
}) {
  const [collect, setCollect] = useState(false),
    [buffer, setBuffer] = useState<GroupMember[]>([]),
    [active, setActive] = useState<string | null>(null),
    [filter, setFilter] = useState("all"),
    [name, setName] = useState(""),
    [editSheet, setEditSheet] = useState("");
  const groups = project.groups || [],
    current = groups.find((g) => g.id === active);
  const selectionRefs = uniqueMembers([
    ...selectionMembers(project, sheetId, selection),
    ...lineMembers,
  ]);
  const signature = JSON.stringify(selectionRefs);
  useEffect(() => {
    if (collect) setBuffer((old) => uniqueMembers([...old, ...selectionRefs]));
  }, [signature, collect]);
  useEffect(() => {
    if (current)
      onHighlight(
        current.members.filter((m) => filter === "all" || m.kind === filter),
      );
    else onHighlight([]);
  }, [active, filter, project.groups, project.sheets]);
  useEffect(() => {
    if (active && !current) {
      setActive(null);
      setName("");
    }
  }, [project.groups]);
  const save = () => {
    const members = uniqueMembers([...buffer, ...selectionRefs]);
    if (!members.length) return;
    const next = current
      ? groups.map((g) =>
          g.id === current.id
            ? { ...g, members: uniqueMembers([...g.members, ...members]) }
            : g,
        )
      : [
          ...groups,
          {
            id: crypto.randomUUID(),
            name: name.trim() || "群组 " + (groups.length + 1),
            members,
          },
        ];
    if (onChange(next)) {
      setActive(
        next[next.length - 1].id === active
          ? active
          : current?.id || next[next.length - 1].id,
      );
      setCollect(false);
      setBuffer([]);
    }
  };
  return (
    <section className="groups-panel">
      <h3>群组</h3>
      <p>跨对象保存点、线、面；群组不绑定运动。</p>
      <div className="group-actions">
        <button
          disabled={blocked}
          onClick={() => {
            setActive(null);
            setName("");
            setBuffer([]);
            setCollect(true);
          }}
        >
          新建群组 / 收集成员
        </button>
        <button
          disabled={blocked || !current}
          onClick={() => {
            setBuffer([]);
            setCollect(true);
          }}
        >
          向当前组收集
        </button>
      </div>
      {collect && (
        <div className="group-collect">
          <p>
            收集中：{buffer.length} 个成员。可切换对象和点线面模式继续选择。
          </p>
          <input
            aria-label="新群组名称"
            value={name}
            placeholder="默认自动命名"
            onChange={(e) => setName(e.target.value)}
          />
          <button
            disabled={!buffer.length && !selectionRefs.length}
            onClick={save}
          >
            确认保存群组成员
          </button>
          <button
            onClick={() => {
              setCollect(false);
              setBuffer([]);
            }}
          >
            取消收集
          </button>
        </div>
      )}
      <div className="group-list">
        {groups.map((g) => {
          const invalid = g.members.filter(
            (m) => !groupGeometry(project, m),
          ).length;
          return (
            <button
              key={g.id}
              aria-pressed={active === g.id}
              onClick={() => {
                setActive(g.id);
                setName(g.name);
                setCollect(false);
              }}
            >
              {g.name} · {g.members.length}
              {invalid ? " · 失效 " + invalid : ""}
            </button>
          );
        })}
      </div>
      {current && (
        <>
          <label>
            群组名称
            <input
              aria-label="群组名称"
              value={name}
              maxLength={200}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => {
                if (name.trim() && name !== current.name)
                  onChange(
                    groups.map((g) =>
                      g.id === current.id ? { ...g, name: name.trim() } : g,
                    ),
                  );
              }}
            />
          </label>
          <label>
            成员类型
            <select
              aria-label="群组成员类型"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">全部混合成员</option>
              {Object.entries(groupLabels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v} · {current.members.filter((m) => m.kind === k).length}
                </option>
              ))}
            </select>
          </label>
          <label>
            编辑对象
            <select
              aria-label="群组编辑对象"
              value={editSheet || sheetId}
              onChange={(e) => setEditSheet(e.target.value)}
            >
              {project.sheets
                .filter((s) => current.members.some((m) => m.sheetId === s.id))
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </label>
          <button
            onClick={() =>
              onActivate(
                current.members.filter(
                  (m) =>
                    m.sheetId === (editSheet || sheetId) &&
                    (filter === "all" || m.kind === filter) &&
                    !!groupGeometry(project, m),
                ),
              )
            }
          >
            用筛选成员进入编辑
          </button>
          <p>
            混合成员保持高亮；编辑按对象和类型筛选。多个面可从列表指定当前编辑面。
          </p>
          <div className="group-members">
            {current.members
              .filter((m) => filter === "all" || m.kind === filter)
              .map((m) => {
                const valid = !!groupGeometry(project, m);
                return (
                  <div key={memberKey(m)}>
                    <button disabled={!valid} onClick={() => onFocus(m)}>
                      {project.sheets.find((s) => s.id === m.sheetId)?.name ||
                        "对象已删除"}{" "}
                      · {groupLabels[m.kind]} ·{" "}
                      {valid ? m.id.slice(-10) : "失效"}
                    </button>
                    <button
                      aria-label={"移除成员 " + m.id}
                      onClick={() =>
                        onChange(
                          groups.map((g) =>
                            g.id === current.id
                              ? {
                                  ...g,
                                  members: g.members.filter(
                                    (r) => memberKey(r) !== memberKey(m),
                                  ),
                                }
                              : g,
                          ),
                        )
                      }
                    >
                      ×
                    </button>
                  </div>
                );
              })}
          </div>
          <button
            onClick={() =>
              onChange(
                groups.map((g) =>
                  g.id === current.id
                    ? {
                        ...g,
                        members: g.members.filter(
                          (m) => !!groupGeometry(project, m),
                        ),
                      }
                    : g,
                ),
              )
            }
          >
            清理失效成员
          </button>
          <button
            onClick={() => {
              onChange(groups.filter((g) => g.id !== current.id));
              setActive(null);
            }}
          >
            删除群组（保留几何）
          </button>
          <button
            onClick={() => {
              setActive(null);
              onHighlight([]);
            }}
          >
            取消群组高亮
          </button>
        </>
      )}
    </section>
  );
}
