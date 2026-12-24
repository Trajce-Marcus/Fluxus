import { useState, useEffect, useCallback, useRef } from 'react';
import { useHeldRecord, useWorkbench } from '../WorkbenchContext';
import { RecordDetails } from './RecordDetails';
import { RelatedRecords } from './RelatedRecords';
import { ActivityHistoryList } from './ActivityHistoryList';
import { MessagesList, sentByHistory, useRecordMessages } from './MessagesList';
import type { RecordInstance } from '@fluxus/engine';
import { AvailableActivities } from './AvailableActivities';
import { SchemaNavigator } from './SchemaNavigator';
import { NoOperationNotice } from './OperationPicker';

type NavEntry = { typeId: string; recordId: string };

const schemaBtnStyle: React.CSSProperties = {
  background: 'none',
  border: '1px solid #e2e8f0',
  borderRadius: 4,
  padding: '3px 10px',
  fontSize: 11,
  cursor: 'pointer',
  color: '#3b82f6',
  fontWeight: 500,
  letterSpacing: '0.02em',
};

const navBtnStyle = (enabled: boolean): React.CSSProperties => ({
  background: 'none',
  border: '1px solid #e2e8f0',
  borderRadius: 4,
  padding: '3px 10px',
  fontSize: 14,
  cursor: enabled ? 'pointer' : 'default',
  color: enabled ? '#374151' : '#cbd5e1',
  lineHeight: 1,
});

export function RecordView() {
  const { operationId, selectedRecord, selectedRecordType, getRecordAndType, isRecordFetched } = useWorkbench();

  const [viewedTypeId, setViewedTypeId] = useState<string | null>(null);
  const [viewedRecordId, setViewedRecordId] = useState<string | null>(null);
  const [backStack, setBackStack] = useState<NavEntry[]>([]);
  const [forwardStack, setForwardStack] = useState<NavEntry[]>([]);
  const [showSchemaNav, setShowSchemaNav] = useState(false);

  const viewedTypeIdRef = useRef(viewedTypeId);
  const viewedRecordIdRef = useRef(viewedRecordId);
  viewedTypeIdRef.current = viewedTypeId;
  viewedRecordIdRef.current = viewedRecordId;

  // When the selected record changes, sync viewed state from the record's own typeRef
  useEffect(() => {
    setViewedTypeId(selectedRecord?.typeRef ?? null);
    setViewedRecordId(selectedRecord?.id ?? null);
    setBackStack([]);
    setForwardStack([]);
  }, [selectedRecord?.id]);

  // Whichever record is on screen is held by id, in full — selected from the
  // list, after a create, followed by reference, a related row, back or
  // forward — and let go when the view moves on (CONSOLE_RECORD_FETCHING §4).
  const viewStatus = useHeldRecord(viewedRecordId);

  const navigateTo = useCallback((typeId: string, recordId: string) => {
    const curType = viewedTypeIdRef.current;
    const curRecord = viewedRecordIdRef.current;
    if (curType && curRecord) {
      setBackStack(prev => [...prev, { typeId: curType, recordId: curRecord }]);
    }
    setForwardStack([]);
    setViewedTypeId(typeId);
    setViewedRecordId(recordId);
  }, []);

  const navigateBack = useCallback(() => {
    setBackStack(prev => {
      if (prev.length === 0) return prev;
      const entry = prev[prev.length - 1];
      const curType = viewedTypeIdRef.current;
      const curRecord = viewedRecordIdRef.current;
      if (curType && curRecord) {
        setForwardStack(f => [...f, { typeId: curType, recordId: curRecord }]);
      }
      setViewedTypeId(entry.typeId);
      setViewedRecordId(entry.recordId);
      return prev.slice(0, -1);
    });
  }, []);

  const navigateForward = useCallback(() => {
    setForwardStack(prev => {
      if (prev.length === 0) return prev;
      const entry = prev[prev.length - 1];
      const curType = viewedTypeIdRef.current;
      const curRecord = viewedRecordIdRef.current;
      if (curType && curRecord) {
        setBackStack(b => [...b, { typeId: curType, recordId: curRecord }]);
      }
      setViewedTypeId(entry.typeId);
      setViewedRecordId(entry.recordId);
      return prev.slice(0, -1);
    });
  }, []);

  if (!selectedRecord) {
    return (
      <div className="panel-body" style={{ position: 'relative' }}>
        {selectedRecordType && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
            <button onClick={() => setShowSchemaNav(true)} style={schemaBtnStyle} title="Schema Navigator">
              Schema
            </button>
          </div>
        )}
        {!operationId ? (
          <NoOperationNotice what="records and run activities" />
        ) : (
          <div style={{ color: '#94a3b8', padding: 8, fontSize: 13 }}>
            {selectedRecordType
              ? 'Select a record from the grid to view details.'
              : 'Select a record type, then a record.'}
          </div>
        )}
        {showSchemaNav && selectedRecordType && (
          <SchemaNavigator
            initialTypeId={selectedRecordType.id}
            onClose={() => setShowSchemaNav(false)}
          />
        )}
      </div>
    );
  }

  // Nothing shows — and no form opens — until the record is held by id: a
  // list row brings labels, not the records its references point at, and a
  // form's expressions may follow them.
  const ready = viewedRecordId !== null && viewStatus === 'loaded' && isRecordFetched(viewedRecordId);
  const viewedData = ready && viewedTypeId ? getRecordAndType(viewedTypeId, viewedRecordId!) : null;

  const canGoBack = backStack.length > 0;
  const canGoForward = forwardStack.length > 0;

  const navRow = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
      <button onClick={navigateBack} disabled={!canGoBack} style={navBtnStyle(canGoBack)} title="Back">←</button>
      <button onClick={navigateForward} disabled={!canGoForward} style={navBtnStyle(canGoForward)} title="Forward">→</button>
      <button onClick={() => setShowSchemaNav(true)} style={{ ...schemaBtnStyle, marginLeft: 'auto' }} title="Schema Navigator">
        Schema
      </button>
    </div>
  );

  if (!viewedData) {
    return (
      <>
        <div className="panel-header">{navRow}</div>
        <div className="panel-body" style={{ color: '#94a3b8', padding: 8, fontSize: 13 }}>
          {viewStatus === 'loading' && !ready ? 'Loading record…' : 'Could not load this record.'}
          {showSchemaNav && selectedRecordType && (
            <SchemaNavigator initialTypeId={viewedTypeId ?? selectedRecordType.id} onClose={() => setShowSchemaNav(false)} />
          )}
        </div>
      </>
    );
  }

  const viewedRecord = viewedData.record;
  const viewedTypeDef = viewedData.typeDef;

  return (
    <>
      <div className="panel-header">
        {navRow}
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#0f172a' }}>
          {viewedTypeDef.name.endsWith('s') ? viewedTypeDef.name.slice(0, -1) : viewedTypeDef.name}
        </h2>
        <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
          id: {viewedRecord.id}
        </div>
      </div>

      <div className="panel-body">
        <AvailableActivities record={viewedRecord} workflow={viewedTypeDef.workflow} />
        <div style={{ borderTop: '1px solid #f1f5f9', margin: '16px 0' }} />
        <RecordDetails record={viewedRecord} typeDef={viewedTypeDef} navigateTo={navigateTo} />
        <RelatedRecords typeId={viewedTypeDef.id} recordId={viewedRecord.id} navigateTo={navigateTo} />
        <div style={{ borderTop: '1px solid #f1f5f9', margin: '16px 0' }} />
        <RecordMessages record={viewedRecord} />

        {showSchemaNav && (
          <SchemaNavigator
            initialTypeId={viewedTypeDef.id}
            onClose={() => setShowSchemaNav(false)}
          />
        )}
      </div>
    </>
  );
}

/** The record's messages and its activity history, reading the messages once for both. */
function RecordMessages({ record }: { record: RecordInstance }) {
  const messages = useRecordMessages(record.id);
  return (
    <>
      <MessagesList messages={messages} sentBy={sentByHistory(record.activityHistory)} />
      <ActivityHistoryList record={record} messages={messages} />
    </>
  );
}
