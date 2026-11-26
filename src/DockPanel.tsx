import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  GripHorizontal,
  PanelRight,
  ExternalLink,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
interface Layout {
  floating: boolean;
  x: number;
  y: number;
  collapsed: boolean;
}
let top = 100;
const limit = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(Math.max(min, max), n));
export default function DockPanel({
  id,
  title,
  children,
  className = "",
  hidden = false,
}: {
  id: string;
  title: string;
  children: ReactNode;
  className?: string;
  hidden?: boolean;
}) {
  const key = "boxvisual.panel." + id;
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      const l = JSON.parse(localStorage.getItem(key) || "null");
      if (
        l &&
        typeof l.floating === "boolean" &&
        Number.isFinite(l.x) &&
        Number.isFinite(l.y)
      )
        return l;
    } catch {}
    return {
      floating: false,
      x: Math.max(20, window.innerWidth - 740),
      y: 150,
      collapsed: false,
    };
  });
  const [z, setZ] = useState(100),
    host = useRef<HTMLElement>(null),
    drag = useRef<{ x: number; y: number; left: number; top: number } | null>(
      null,
    );
  const constrain = (l: Layout): Layout => ({
    ...l,
    x: limit(
      l.x,
      8,
      window.innerWidth - Math.min(320, window.innerWidth - 16) - 8,
    ),
    y: limit(l.y, 8, window.innerHeight - 48),
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(layout));
    } catch {}
  }, [key, layout]);
  useEffect(() => {
    const resize = () => setLayout((l) => constrain(l)),
      reset = () =>
        setLayout((l) => ({
          ...constrain(l),
          floating: false,
          collapsed: false,
        }));
    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("boxvisual:reset-panels", reset);
    const open = (e: Event) => {
      if ((e as CustomEvent).detail === id)
        setLayout((l) => ({ ...constrain(l), collapsed: false }));
    };
    window.addEventListener("boxvisual:open-panel", open);
    return () => {
      window.removeEventListener("resize", resize);
      window.removeEventListener("boxvisual:reset-panels", reset);
      window.removeEventListener("boxvisual:open-panel", open);
    };
  }, []);
  const float = () => {
    setLayout((l) =>
      constrain({ ...l, floating: !l.floating, collapsed: false }),
    );
    setZ(++top);
  };
  return (
    <section
      hidden={hidden}
      ref={host}
      data-panel={id}
      data-floating={layout.floating}
      className={`dock-panel ${layout.floating ? "is-floating" : ""} ${className}`}
      style={
        layout.floating
          ? {
              position: "fixed",
              left: layout.x,
              top: layout.y,
              zIndex: z,
              width: "min(320px, calc(100vw - 16px))",
            }
          : undefined
      }
      onPointerDownCapture={() => {
        if (layout.floating) setZ(++top);
      }}
    >
      <div
        className="dock-bar"
        onDoubleClick={float}
        onPointerDown={(e) => {
          if (
            e.button !== 0 ||
            (e.target as Element).closest("button,input,select")
          )
            return;
          e.preventDefault();
          e.stopPropagation();
          const rect = host.current!.getBoundingClientRect();
          const left = layout.floating
              ? layout.x
              : limit(rect.left - 335, 8, window.innerWidth - 328),
            y = layout.floating ? layout.y : rect.top;
          drag.current = { x: e.clientX, y: e.clientY, left, top: y };
          setLayout((l) => constrain({ ...l, floating: true, x: left, y }));
          setZ(++top);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d)
            setLayout((l) =>
              constrain({
                ...l,
                x: d.left + e.clientX - d.x,
                y: d.top + e.clientY - d.y,
              }),
            );
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <GripHorizontal size={13} />
        <span>{title}</span>
        {layout.floating && (
          <button
            type="button"
            title={layout.collapsed ? "展开面板" : "折叠面板"}
            onClick={() =>
              setLayout((l) => ({ ...l, collapsed: !l.collapsed }))
            }
          >
            {layout.collapsed ? (
              <ChevronDown size={13} />
            ) : (
              <ChevronUp size={13} />
            )}
          </button>
        )}
        <button
          type="button"
          title={layout.floating ? "停靠回属性栏" : "浮动面板"}
          aria-label={`${title}：${layout.floating ? "停靠" : "浮动"}`}
          onClick={float}
        >
          {layout.floating ? (
            <PanelRight size={13} />
          ) : (
            <ExternalLink size={13} />
          )}
        </button>
      </div>
      <div className="dock-body" hidden={layout.floating && layout.collapsed}>
        {children}
      </div>
    </section>
  );
}
