"use client";

import { Icon } from "@iconify/react";
import archive from "@iconify-icons/gravity-ui/archive";
import arrowDownToLine from "@iconify-icons/gravity-ui/arrow-down-to-line";
import arrowLeft from "@iconify-icons/gravity-ui/arrow-left";
import arrowRight from "@iconify-icons/gravity-ui/arrow-right";
import arrowRightFromSquare from "@iconify-icons/gravity-ui/arrow-right-from-square";
import arrowUpRightFromSquare from "@iconify-icons/gravity-ui/arrow-up-right-from-square";
import arrowsRotateRight from "@iconify-icons/gravity-ui/arrows-rotate-right";
import bars from "@iconify-icons/gravity-ui/bars";
import bell from "@iconify-icons/gravity-ui/bell";
import bellDot from "@iconify-icons/gravity-ui/bell-dot";
import calendar from "@iconify-icons/gravity-ui/calendar";
import chartColumn from "@iconify-icons/gravity-ui/chart-column";
import check from "@iconify-icons/gravity-ui/check";
import chevronDown from "@iconify-icons/gravity-ui/chevron-down";
import chevronLeft from "@iconify-icons/gravity-ui/chevron-left";
import chevronRight from "@iconify-icons/gravity-ui/chevron-right";
import chevronsLeft from "@iconify-icons/gravity-ui/chevrons-left";
import chevronsRight from "@iconify-icons/gravity-ui/chevrons-right";
import circleCheck from "@iconify-icons/gravity-ui/circle-check";
import circleCheckFill from "@iconify-icons/gravity-ui/circle-check-fill";
import circleExclamation from "@iconify-icons/gravity-ui/circle-exclamation";
import circleInfo from "@iconify-icons/gravity-ui/circle-info";
import circleXmark from "@iconify-icons/gravity-ui/circle-xmark";
import clock from "@iconify-icons/gravity-ui/clock";
import cloudArrowUpIn from "@iconify-icons/gravity-ui/cloud-arrow-up-in";
import copy from "@iconify-icons/gravity-ui/copy";
import database from "@iconify-icons/gravity-ui/database";
import display from "@iconify-icons/gravity-ui/display";
import ellipsis from "@iconify-icons/gravity-ui/ellipsis";
import ellipsisVertical from "@iconify-icons/gravity-ui/ellipsis-vertical";
import funnel from "@iconify-icons/gravity-ui/funnel";
import gear from "@iconify-icons/gravity-ui/gear";
import globe from "@iconify-icons/gravity-ui/globe";
import key from "@iconify-icons/gravity-ui/key";
import layoutCellsLarge from "@iconify-icons/gravity-ui/layout-cells-large";
import link from "@iconify-icons/gravity-ui/link";
import listCheck from "@iconify-icons/gravity-ui/list-check";
import lock from "@iconify-icons/gravity-ui/lock";
import magnifier from "@iconify-icons/gravity-ui/magnifier";
import minus from "@iconify-icons/gravity-ui/minus";
import moon from "@iconify-icons/gravity-ui/moon";
import paperPlane from "@iconify-icons/gravity-ui/paper-plane";
import pause from "@iconify-icons/gravity-ui/pause";
import pencil from "@iconify-icons/gravity-ui/pencil";
import play from "@iconify-icons/gravity-ui/play";
import plus from "@iconify-icons/gravity-ui/plus";
import pulse from "@iconify-icons/gravity-ui/pulse";
import shieldCheck from "@iconify-icons/gravity-ui/shield-check";
import shieldKeyhole from "@iconify-icons/gravity-ui/shield-keyhole";
import sliders from "@iconify-icons/gravity-ui/sliders";
import sun from "@iconify-icons/gravity-ui/sun";
import terminal from "@iconify-icons/gravity-ui/terminal";
import trashBin from "@iconify-icons/gravity-ui/trash-bin";
import tray from "@iconify-icons/gravity-ui/tray";
import triangleExclamation from "@iconify-icons/gravity-ui/triangle-exclamation";
import xmark from "@iconify-icons/gravity-ui/xmark";

const languages = {
  width: 24,
  height: 24,
  body: '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m5 8l6 6m-7 0l6-6l2-3M2 5h12M7 2h1m14 20l-5-10l-5 10m2-4h6"/>',
};

const icons = {
  archive,
  arrowDown: arrowDownToLine,
  arrowLeft,
  arrowRight,
  arrowUpRight: arrowUpRightFromSquare,
  bell,
  bellDot,
  calendar,
  chart: chartColumn,
  check,
  chevron: chevronRight,
  chevronDown,
  chevronLeft,
  chevronRight,
  chevronsLeft,
  chevronsRight,
  circleCheck,
  circleCheckFill,
  circleExclamation,
  circleInfo,
  circleXmark,
  clock,
  cloudUpload: cloudArrowUpIn,
  copy,
  database,
  display,
  edit: pencil,
  ellipsis,
  ellipsisVertical,
  external: arrowUpRightFromSquare,
  funnel,
  gear,
  globe,
  inbox: tray,
  info: circleInfo,
  key,
  languages,
  link,
  listCheck,
  lock,
  logout: arrowRightFromSquare,
  menu: bars,
  minus,
  moon,
  more: ellipsis,
  pause,
  play,
  plus,
  pulse,
  refresh: arrowsRotateRight,
  search: magnifier,
  send: paperPlane,
  shield: shieldCheck,
  shieldKeyhole,
  sliders,
  squares: layoutCellsLarge,
  sun,
  terminal,
  trash: trashBin,
  warning: triangleExclamation,
  close: xmark,
};

export type IconName = keyof typeof icons;

export function Glyph({
  name,
  className = "",
  size = 16,
}: {
  name: IconName;
  className?: string;
  size?: number;
}) {
  return (
    <Icon
      icon={icons[name]}
      width={size}
      height={size}
      aria-hidden="true"
      className={`shrink-0 ${className}`.trim()}
    />
  );
}
