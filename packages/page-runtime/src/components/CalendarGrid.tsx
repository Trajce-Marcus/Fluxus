/// <reference path="../css-text.d.ts" />
// The grid of days and hours: **the only file that knows FullCalendar**
// (docs/CALENDAR.md §3), so that it can be replaced. Loaded separately, by a
// page that has a calendar; its styles come with it, as text.

import { useEffect, useRef, type ComponentRef } from 'react';
import FullCalendar from '@fullcalendar/react';
import dayGrid from '@fullcalendar/react/daygrid';
import timeGrid from '@fullcalendar/react/timegrid';
import theme from '@fullcalendar/react/themes/classic';
import skeletonCss from '@fullcalendar/react/skeleton.css?inline';
import themeCss from '@fullcalendar/react/themes/classic/theme.css?inline';
import paletteCss from '@fullcalendar/react/themes/classic/palette.css?inline';
import { timesOf, type CalendarBlock, type CalendarView } from './calendarBlocks';

// Its colours are set on `:root`, which matches nothing inside the Console's
// shadow root. `:host` is that root's own element.
const css = [skeletonCss, themeCss, paletteCss].join('\n').replace(/:where\(:root\)/g, ':where(:root, :host)').replace(/:root(?=\s*\{)/g, ':root, :host');

const VIEW = { day: 'timeGridDay', week: 'timeGridWeek', month: 'dayGridMonth' } as const;

export interface CalendarGridProps {
  blocks: CalendarBlock[];
  view: CalendarView;
  day: Date;
  hours: { from: number; to: number };
  /** Say whose each block is: more than one person is shown. */
  withPerson: boolean;
  /** One day under the phone's own row of days, which already names it. */
  phone: boolean;
  onSelect: (block: CalendarBlock) => void;
}

const time = (hour: number): string => `${String(hour).padStart(2, '0')}:00:00`;

const hourName = (hour: number): string => `${hour % 12 || 12} ${hour % 24 < 12 ? 'am' : 'pm'}`;

/** A strip too short for its words at full size, or for any. */
const shortness = ({ state, start, end }: CalendarBlock): string => {
  const minutes = (end.getTime() - start.getTime()) / 60_000;
  return state.look !== 'strip' || minutes >= 15 ? '' : minutes >= 12 ? ' cal-short' : ' cal-short cal-tiny';
};

const blockOf = (event: { extendedProps: Record<string, unknown> }): CalendarBlock => event.extendedProps.block as CalendarBlock;

function BlockText({ block, view, withPerson }: { block: CalendarBlock; view: CalendarView; withPerson: boolean }) {
  const times = timesOf(block.start, block.end);
  const hint = [block.title, ...block.lines, times, block.person].filter(Boolean).join('\n');
  if (view === 'month') {
    return <div className="cal-chip" title={hint}>{times.split(' – ')[0].replace(':00', '')} {block.title}{withPerson && block.person ? ` · ${block.person}` : ''}</div>;
  }
  return (
    <div className="cal-in" title={hint}>
      <b>{block.title}</b>
      {block.state.look !== 'strip' && (
        <>
          {block.lines.map((line, i) => <span key={i}>{line}</span>)}
          {withPerson && block.person && <span>{block.person}</span>}
          {block.state.look === 'solid' && <span>{times}</span>}
        </>
      )}
    </div>
  );
}

export default function CalendarGrid({ blocks, view, day, hours, withPerson, phone, onSelect }: CalendarGridProps) {
  const calendar = useRef<ComponentRef<typeof FullCalendar>>(null);
  const at = day.getTime();
  useEffect(() => {
    // After this render: FullCalendar draws at once, which React refuses inside an effect.
    let gone = false;
    queueMicrotask(() => { if (!gone) calendar.current?.getApi().changeView(VIEW[view], new Date(at)); });
    return () => { gone = true; };
  }, [view, at]);

  return (
    <>
      <style>{css}</style>
      <FullCalendar
        ref={calendar}
        plugins={[dayGrid, timeGrid, theme]}
        initialView={VIEW[view]}
        initialDate={day}
        headerToolbar={false}
        locale="en-au"
        firstDay={1}
        height="auto"
        allDaySlot={false}
        dayHeaders={!(phone && view === 'day')}
        slotMinTime={time(hours.from)}
        slotMaxTime={time(hours.to)}
        slotMinHeight={30}
        // Our own words for the hours: FullCalendar 7.2.0 writes the current hour
        // in place of the one that falls on 1 January 1970 00:00 UTC, which is
        // 10 am in Melbourne and 8 am in Perth.
        slotHeaderContent={(info: { time?: { milliseconds: number } | null }) => (info.time ? hourName(info.time.milliseconds / 3_600_000) : '')}
        slotEventOverlap={false}
        eventMinHeight={0}
        nowIndicator
        dayMaxEvents={3}
        popoverClass="cal-more" // drawn outside .cal-root
        moreLinkText={(n: number) => `+${n} more`}
        // Drives and the like say nothing at a month's scale.
        events={blocks.filter((b) => view !== 'month' || b.state.look !== 'strip').map((block) => ({
          id: block.id, title: block.title, start: block.start, end: block.end, display: 'block', interactive: block.state.clickable,
          className: `cal-block cal-${block.colour} cal-${block.state.look}${block.state.clickable ? ' cal-opens' : ''}${shortness(block)}`,
          extendedProps: { block },
        }))}
        eventContent={(info: { event: { extendedProps: Record<string, unknown> } }) => <BlockText block={blockOf(info.event)} view={view} withPerson={withPerson} />}
        eventClick={(info: { event: { extendedProps: Record<string, unknown> }; jsEvent: Event }) => {
          info.jsEvent.preventDefault();
          const block = blockOf(info.event);
          if (block.state.clickable) onSelect(block);
        }}
      />
    </>
  );
}
