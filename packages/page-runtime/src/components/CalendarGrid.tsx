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
import { blockTimes, type CalendarBlock, type CalendarView } from './calendarBlocks';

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
  /** The block the reader searched for, to mark. */
  found: string | null;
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

/** Opens Google Maps in a new tab, or its app on a phone. */
function Directions({ url }: { url: string }) {
  return (
    // Enter on it opens the map; the block around it would take the key for its own click.
    <a className="cal-map" href={url} target="_blank" rel="noopener noreferrer" aria-label="Directions" title="Directions in Google Maps"
      onKeyDown={(e) => e.stopPropagation()}>
      <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" d="M8 1a5 5 0 0 0-5 5c0 3.6 5 9 5 9s5-5.4 5-9a5 5 0 0 0-5-5Zm0 7a2 2 0 1 1 0-4 2 2 0 0 1 0 4Z" />
      </svg>
    </a>
  );
}

function BlockText({ block, view, withPerson }: { block: CalendarBlock; view: CalendarView; withPerson: boolean }) {
  const times = blockTimes(block);
  const when = [block.timeLabel, times].filter(Boolean).join(', ');
  const hint = [block.title, ...block.lines, when, block.person].filter(Boolean).join('\n');
  if (view === 'month') {
    return <div className="cal-chip" title={hint}>{times && `${times.split(' – ')[0].replace(':00', '')} `}{block.title}{withPerson && block.person ? ` · ${block.person}` : ''}</div>;
  }
  if (block.wholeDay) {
    // Every word, whatever its look: nothing else says it.
    return (
      <div className="cal-in cal-whole" title={hint}>
        <b>{withPerson && block.person ? `${block.person}: ` : ''}{block.title}</b>
        {block.lines.map((line, i) => <span key={i}>{line}</span>)}
      </div>
    );
  }
  return (
    <div className={block.directions ? 'cal-in cal-goes' : 'cal-in'} title={hint}>
      <b>{block.title}</b>
      {block.directions && <Directions url={block.directions} />}
      {block.state.look !== 'strip' && (
        <>
          {block.lines.map((line, i) => <span key={i} className={i === block.lines.length - 1 ? 'cal-last' : undefined}>{line}</span>)}
          {withPerson && block.person && <span>{block.person}</span>}
          {block.state.look === 'solid' && <span>{when}</span>}
        </>
      )}
    </div>
  );
}

export default function CalendarGrid({ blocks, view, day, hours, withPerson, phone, found, onSelect }: CalendarGridProps) {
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
        allDaySlot={blocks.some((b) => b.wholeDay)}
        allDayHeaderContent="" // the row says itself what it is
        dayHeaders={!(phone && view === 'day')}
        slotMinTime={time(hours.from)}
        slotMaxTime={time(hours.to)}
        slotMinHeight={30}
        // Our own words for the hours: FullCalendar 7.2.0 writes the current hour
        // in place of the one that falls on 1 January 1970 00:00 UTC, which is
        // 10 am in Melbourne and 8 am in Perth.
        slotHeaderContent={(info: { time?: { milliseconds: number } | null }) => (info.time ? <span className="cal-label">{hourName(info.time.milliseconds / 3_600_000)}</span> : '')}
        // The library sets its own size on these two, larger than the app's.
        dayHeaderContent={(info: { text: string }) => <span className="cal-label">{info.text}</span>}
        slotEventOverlap={false}
        eventMinHeight={0}
        nowIndicator
        dayMaxEvents={3}
        popoverClass="cal-more" // drawn outside .cal-root
        moreLinkText={(n: number) => `+${n} more`}
        // Drives and the like say nothing at a month's scale.
        events={blocks.filter((b) => view !== 'month' || b.state.look !== 'strip').map((block) => ({
          id: block.id, title: block.title, start: block.start, end: block.end, allDay: block.wholeDay, display: 'block', interactive: block.state.clickable,
          className: `cal-block cal-${block.colour} cal-${block.state.look}${block.state.clickable ? ' cal-opens' : ''}${shortness(block)}${block.id === found ? ' cal-found' : ''}`,
          extendedProps: { block },
        }))}
        eventContent={(info: { event: { extendedProps: Record<string, unknown> } }) => <BlockText block={blockOf(info.event)} view={view} withPerson={withPerson} />}
        eventClick={(info: { event: { extendedProps: Record<string, unknown> }; jsEvent: Event }) => {
          if ((info.jsEvent.target as Element).closest?.('.cal-map')) return; // the map, not the block
          info.jsEvent.preventDefault();
          const block = blockOf(info.event);
          if (block.state.clickable) onSelect(block);
        }}
      />
    </>
  );
}
