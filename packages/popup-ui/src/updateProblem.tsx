import type React from "react";
import { useState } from "react";
import { Check, Copy, TriangleAlert } from "lucide-react";

// Moonly Stream · aviso cuando hay versión nueva pero no se pudo instalar sola.
// Dice el motivo y el único paso que lo arregla, con el comando listo para copiar.

export type UpdateProblemKind = "no-helper" | "wrong-folder" | "helper-failed";

export interface UpdateProblemView {
  latest: string;
  current: string;
  problem: UpdateProblemKind;
}

const INSTALL = {
  mac: {
    app: "Terminal (Cmd + Espacio y escribe «Terminal»)",
    command:
      "curl -fsSL https://raw.githubusercontent.com/TVALEJO/Moonly-Stream/main/scripts/mac/instalar.sh | bash",
    folder: "~/Library/Application Support/Moonly Stream/extension",
    folderHint: "En la ventana para elegir carpeta pulsa Cmd + Shift + G y pega la ruta.",
  },
  windows: {
    app: "PowerShell (tecla Windows y escribe «PowerShell»)",
    command:
      "irm https://raw.githubusercontent.com/TVALEJO/Moonly-Stream/main/scripts/windows/instalar.ps1 | iex",
    folder: "%LOCALAPPDATA%\\Moonly Stream\\extension",
    folderHint: "Pega la ruta en la barra de direcciones de la ventana para elegir carpeta.",
  },
};

export function detectDesktop(userAgent: string): "mac" | "windows" {
  return /Windows/i.test(userAgent) ? "windows" : "mac";
}

function CopyRow({ text, copy }: { text: string; copy(text: string): Promise<boolean> }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-1 flex items-start gap-1.5">
      <code className="min-w-0 flex-1 break-all rounded-md bg-white/70 px-2 py-1 font-mono text-[10.5px] text-zinc-800 dark:bg-black/30 dark:text-zinc-100">
        {text}
      </code>
      <button
        type="button"
        onClick={() =>
          void copy(text).then((ok) => {
            setCopied(ok);
            if (ok) setTimeout(() => setCopied(false), 1800);
          })
        }
        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-600 px-2 py-1 text-[10.5px] font-semibold text-white outline-none hover:bg-amber-700 focus-visible:ring-2 focus-visible:ring-amber-400/60"
      >
        {copied ? <Check size={11} /> : <Copy size={11} />}
        {copied ? "Copiado" : "Copiar"}
      </button>
    </div>
  );
}

export function UpdateProblemNotice({
  status,
  desktop,
  copy,
}: {
  status: UpdateProblemView;
  desktop: "mac" | "windows";
  copy(text: string): Promise<boolean>;
}): React.ReactElement {
  const os = INSTALL[desktop];
  const install = status.problem !== "wrong-folder";
  return (
    <div
      data-update-problem={status.problem}
      role="alert"
      className="rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-2.5 text-[11.5px] leading-snug text-zinc-700 dark:border-amber-400/20 dark:bg-amber-500/[0.08] dark:text-zinc-200"
    >
      <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-amber-800 dark:text-amber-300">
        <TriangleAlert size={14} />
        La versión {status.latest} no se pudo instalar sola (tienes la {status.current})
      </p>
      <p className="mt-1">
        {status.problem === "no-helper"
          ? "Esta extensión no se instaló con el instalador, así que no hay quien baje las versiones nuevas."
          : status.problem === "wrong-folder"
            ? "La versión nueva ya se descargó, pero Chrome carga la extensión desde otra carpeta."
            : "El ayudante del instalador no pudo bajar la versión nueva."}{" "}
        Se arregla una sola vez:
      </p>
      <ol className="mt-1.5 list-decimal space-y-1.5 ps-4">
        {install ? (
          <li>
            Abre {os.app}, pega esto y pulsa Enter:
            <CopyRow text={os.command} copy={copy} />
          </li>
        ) : null}
        <li>
          Abre <b>chrome://extensions</b> (con el <b>Modo de desarrollador</b> activado), pulsa{" "}
          <b>Cargar descomprimida</b> y elige esta carpeta. {os.folderHint}
          <CopyRow text={os.folder} copy={copy} />
        </li>
        <li>
          Si queda otra «Moonly Stream» repetida, quita la que no sea de esa carpeta. Tus ajustes
          vuelven solos desde tu cuenta de Google.
        </li>
      </ol>
    </div>
  );
}
