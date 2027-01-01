// @fluxus/engine — the shared activity engine (SDM core). One pipeline for
// every host: runActivity + the Store contract + the DSL bridge. Extracted
// from @fluxus/sdm at the Extraction milestone; see docs/SPEC.md.
//
// Named exports only (no wildcard barrels) — conventions.md tree-shaking rules.

export { createEngine } from './engine';
export { AfterHookFailedError, AUTOMATION_AUTHOR } from './engine';
export type { Engine, EngineOptions, ActivityAvailability, RunActivityOptions } from './engine';

export type { ModelStore, Savepoint, Store, WaitingStore } from './store';
export { MemoryAdapter, coerceFieldValues, mergeUsage, newEntryId, newRecordId, shapeNewRecord, uniqueValues } from './memoryAdapter';
export { ACCESS_EMAIL, APPS_RECORD_TYPE, APPS_RECORD_TYPE_DEF, APPS_WORKFLOW, APPS_WORKFLOW_DEF, CONSOLE_EDIT, MIGRATION_EDIT, PUBLIC_ROLE, RESERVED_IDS } from './platformApps';
export type { AppScope } from './platformApps';
export { RecordAccessDeniedError } from './errors';
export type { MemoryAdapterOptions, ReferenceLabel } from './memoryAdapter';

export { buildGeoModule } from './services/geo';
export { buildTimeModule } from './services/time';
export { buildMathModule } from './services/math';
export { buildNotifyModule, checkEmail, checkSms, emailLogLine, smsLogLine, toAustralianMobile, MAX_EMAIL_ATTACHMENTS, MAX_SMS_BODY } from './services/notify';
export type { EmailRequest, NotifySink, RunHandle, SmsRequest } from './services/notify';

export { evaluateWithGets } from './evaluateWithGets';
export type { GetQueryFn, RoundInvoke, EvaluateWithGetsOptions } from './evaluateWithGets';
export { isNotAvailable, validateSubmission } from './validateSubmission';
export type { SubmissionIssue } from './validateSubmission';

export {
  activityHooks,
  blockingReferences,
  buildDslSchema,
  buildEvalHost,
  buildRecordsHost,
  coerceCaptured,
  coerceCapturedValue,
  defaultFormValue,
  coerceValue,
  compositeSubs,
  fieldLabel,
  flattenCaptured,
  functionSignatures,
  isBlank,
  joinScript,
  nestComposite,
  resolveFunctions,
  shortName,
  fullId,
  toComponentValue,
  toDslRecord,
  DEMO_USER,
} from './bridge';
export type { ScriptContext } from './bridge';

export {
  ATTRIBUTE_TYPES,
  attributeTypeSpec,
  descriptorFields,
  descriptorShapeIssues,
  geoPoint,
  geoPointText,
  isDescriptorType,
  isUploadType,
} from './attributeTypes';
export { attributeFieldRef } from './attributeTypes';
export { FORMAT_LOCALE, formatBoolean, formatDateTime, formatNumber, formatTime, formatValue, isNumberPattern, listText } from './format';
export type { AttributeFieldRef, AttributeTypeSpec, DescriptorField, DescriptorFieldType } from './attributeTypes';

export { modelSchemaTypes, modelRows, withModelTypes } from './modelProjection';
export type { ModelProjectionOptions } from './modelProjection';
export { validateModel, reportModelFindings } from './validateModel';
export {
  ActivityPoolConflictError,
  hasNestedActivities,
  includedActivityIds,
  workflowConditions,
  recordTypesByActivity,
  toActivityPool,
  workflowActivities,
} from './activityPool';
export { formGetIds } from './formGets';
export { createWorkflowReading } from './workflowReading';
export { itemChanges, modelChanges, sameContent, withItemChanges } from './modelChanges';
export type { ItemChange, ModelChanges, ModelItems } from './modelChanges';
export type {
  Check, CheckKind, Follower, Followers, PageList, ReadingApp, ReadingSelection,
  TypeStatuses, WayOffered, WorkflowReading, WorkflowReadingInput, WorkflowSummary,
} from './workflowReading';
export { statusKey } from './conditionReading';
export type { Status } from './conditionReading';
export { readHook } from './hookReading';
export type { ActivityEffects, StatusOutcomes, TouchedRecord, UnknownStatus } from './hookReading';
export type { Finding, ValidateModelOptions } from './validateModel';

export type {
  ActivityDef,
  ActivityHistoryEntry,
  ActivityOption,
  ActivityRawDef,
  ActivityUsage,
  AttributeDef,
  AttributeTypeConfig,
  AttributeUsageDef,
  SectionMarkerDef,
  SolutionModel,
  ContextUser,
  CustomFieldDef,
  FunctionDef,
  RecordInstance,
  RecordTypeDef,
  RoleDef,
  TemplateDef,
  ReverseRefEntry,
  QueryActivityResult,
  ActivityValues,
  ActivityHistoryAnswer,
  ActivityHistoryLine,
  ActivityHistoryView,
  RunActivityResult,
  WorkflowDef,
  WorkflowRawDef,
} from './types';

// The client's grade of the model (CLIENT_TRUST_BOUNDARY §2) — what
// `model.getForOperation` returns and what every browser-side host is typed
// against. Each is the base its full-grade namesake above extends.
export type {
  ClientActivityRawDef,
  ClientAttributeDef,
  ClientAttributeTypeConfig,
  ClientCustomFieldDef,
  ClientRecordTypeDef,
  ClientSolutionModel,
  ClientWorkflowRawDef,
} from './types';
