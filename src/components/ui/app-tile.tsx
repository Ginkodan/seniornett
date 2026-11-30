export type AppTone = "teal" | "blue" | "green" | "amber" | "coral" | "violet";

import Link from "next/link";
import type { ReactNode } from "react";

type AppTileProps = {
  href: string;
  title: string;
  /**
   * What the person will actually do behind this tile, in their words.
   *
   * product-boundaries.md asks for it, and the titles alone do not carry it:
   * "Nachrichten" is the chat tile while "Zeitung" is the news one, and in
   * German "Nachrichten" means news as readily as messages. A name you have
   * not been taught is not a signpost.
   */
  helper?: string;
  icon: ReactNode;
  accent?: AppTone;
  urgent?: boolean;
};

export function AppTile({
  href,
  title,
  helper,
  icon,
  accent = "blue",
  urgent = false,
}: AppTileProps) {
  return (
    <Link
      className="sn-app-tile"
      href={href}
      data-accent={accent}
      aria-label={helper ? `${title}: ${helper}` : title}
    >
      <div className="sn-app-tile-icon" aria-hidden="true">
        {icon}
      </div>
      <div className="sn-app-tile-body">
        <h2 className="sn-app-tile-title">{title}</h2>
        {helper ? <p className="sn-app-tile-helper">{helper}</p> : null}
      </div>
      <span className="sn-app-tile-corner" aria-hidden="true">{urgent ? "!" : "›"}</span>
    </Link>
  );
}
