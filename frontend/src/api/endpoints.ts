/* One function per operation in docs/api/openapi.yaml (208 operations), in spec order. Written from the spec without a
   code generator in the build (a one-off conversion, then kept by hand); the summary and x-roles are in each comment.
   Path ids are positional (in path order), then the body, then the query, then call options.
   Operations that need Idempotency-Key take it in opts; versioned draft writes take If-Match. */

import { call, type CallOptions } from "./client";
import type * as S from "./schema";

const e = encodeURIComponent;

/** GET /healthz: Liveness: the process is up. Roles: public. */
export const getHealthz = (opts?: CallOptions): Promise<S.Health> =>
  call<S.Health>("GET", `/healthz`, { root: true, auth: false, ...opts });
/** GET /readyz: Readiness: database reachable and migrations at head. Roles: public. */
export const getReadyz = (opts?: CallOptions): Promise<S.Health> =>
  call<S.Health>("GET", `/readyz`, { root: true, auth: false, ...opts });
/** POST /auth/login: Staff sign in with login and password. Roles: public. */
export const login = (body: S.LoginRequest, opts?: CallOptions): Promise<S.TokenPair> =>
  call<S.TokenPair>("POST", `/auth/login`, { body, auth: false, ...opts });
/** POST /auth/employee-otps: Send a one-time code to a trainee (tablet sign in). Roles: public. */
export const requestEmployeeOtp = (body: S.EmployeeOtpRequest, opts?: CallOptions): Promise<void> =>
  call<void>("POST", `/auth/employee-otps`, { body, auth: false, ...opts });
/** POST /auth/employee-login: Trainee sign in with employee number and OTP or QR join token. Roles: public. */
export const employeeLogin = (body: S.EmployeeLoginRequest, opts?: CallOptions): Promise<S.TokenPair> =>
  call<S.TokenPair>("POST", `/auth/employee-login`, { body, auth: false, ...opts });
/** POST /auth/refresh: Swap a refresh token for a new pair (the old one is revoked). Roles: public. */
export const refreshToken = (body?: S.RefreshRequest, opts?: CallOptions): Promise<S.TokenPair> =>
  call<S.TokenPair>("POST", `/auth/refresh`, { body, auth: false, ...opts });
/** POST /auth/logout: Revoke the refresh token of this session. Roles: @any, self. */
export const logout = (body?: S.RefreshRequest, opts?: CallOptions): Promise<void> =>
  call<void>("POST", `/auth/logout`, { body, ...opts });
/** GET /me: Who is signed in, their shops, roles and capabilities per shop. Roles: @any, self. */
export const getMe = (opts?: CallOptions): Promise<S.Me> =>
  call<S.Me>("GET", `/me`, { ...opts });
/** PATCH /me: Save personal preferences (current shop, AI switch). Roles: @any. */
export const updateMe = (body: S.MePatch, opts?: CallOptions): Promise<S.Me> =>
  call<S.Me>("PATCH", `/me`, { body, ...opts });
/** GET /plants: Plants the signed-in user may open. Roles: @any. */
export const listPlants = (query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Plant>> =>
  call<S.Page<S.Plant>>("GET", `/plants`, { query, ...opts });
/** GET /plants/{plant_id}/roles: Roles with their capabilities. Roles: @any. */
export const listRoles = (plantId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Role>> =>
  call<S.Page<S.Role>>("GET", `/plants/${e(plantId)}/roles`, { query, ...opts });
/** POST /plants/{plant_id}/roles: Add a role (Masters, Roles). Roles: central, pctl. Caps: masters. */
export const createRole = (plantId: string, body: S.RoleInput, opts?: CallOptions): Promise<S.Role> =>
  call<S.Role>("POST", `/plants/${e(plantId)}/roles`, { body, ...opts });
/** PATCH /plants/{plant_id}/roles/{role_id}: Rename a role or change its scope. Roles: central, pctl. Caps: masters. */
export const updateRole = (plantId: string, roleId: string, body: S.RolePatch, opts?: CallOptions): Promise<S.Role> =>
  call<S.Role>("PATCH", `/plants/${e(plantId)}/roles/${e(roleId)}`, { body, ...opts });
/** DELETE /plants/{plant_id}/roles/{role_id}: Retire a role (soft delete; refused while people hold it). Roles: central, pctl. Caps: masters. */
export const deleteRole = (plantId: string, roleId: string, opts?: CallOptions): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/roles/${e(roleId)}`, { ...opts });
/** PUT /plants/{plant_id}/roles/{role_id}/permissions: Set the capabilities of a role. Roles: central, pctl. Caps: masters. */
export const setRolePermissions = (plantId: string, roleId: string, body: S.RolePermissions, opts?: CallOptions): Promise<S.Role> =>
  call<S.Role>("PUT", `/plants/${e(plantId)}/roles/${e(roleId)}/permissions`, { body, ...opts });
/** GET /plants/{plant_id}/users: People who can sign in (pickers, roster). Roles: @any. */
export const listUsers = (plantId: string, query?: { role_id?: string; shop_id?: string; q?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.AppUser>> =>
  call<S.Page<S.AppUser>>("GET", `/plants/${e(plantId)}/users`, { query, ...opts });
/** GET /plants/{plant_id}/user-roles: Who holds which role in which shop (roster). Roles: @any. */
export const listUserRoles = (plantId: string, query?: { shop_id?: string; role_id?: string; user_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.UserRole>> =>
  call<S.Page<S.UserRole>>("GET", `/plants/${e(plantId)}/user-roles`, { query, ...opts });
/** POST /plants/{plant_id}/user-roles: Give a person a role in a shop. Roles: central, pctl, sadmin. */
export const addUserRole = (plantId: string, body: S.UserRoleInput, opts?: CallOptions): Promise<S.UserRole> =>
  call<S.UserRole>("POST", `/plants/${e(plantId)}/user-roles`, { body, ...opts });
/** DELETE /plants/{plant_id}/user-roles/{user_role_id}: Take a role away from a person in a shop. Roles: central, pctl, sadmin. */
export const removeUserRole = (plantId: string, userRoleId: string, opts?: CallOptions): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/user-roles/${e(userRoleId)}`, { ...opts });
/** GET /plants/{plant_id}/categories: Employee categories. Roles: @any. */
export const listCategories = (plantId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Category>> =>
  call<S.Page<S.Category>>("GET", `/plants/${e(plantId)}/categories`, { query, ...opts });
/** POST /plants/{plant_id}/categories: Add an employee category. Roles: central, pctl, sadmin, vic. Caps: masters, pathway. */
export const createCategory = (plantId: string, body: S.CategoryInput, opts?: CallOptions): Promise<S.Category> =>
  call<S.Category>("POST", `/plants/${e(plantId)}/categories`, { body, ...opts });
/** PATCH /plants/{plant_id}/categories/{category_id}: Rename or describe a category. Roles: central, pctl, sadmin, vic. Caps: masters, pathway. */
export const updateCategory = (plantId: string, categoryId: string, body: S.CategoryPatch, opts?: CallOptions): Promise<S.Category> =>
  call<S.Category>("PATCH", `/plants/${e(plantId)}/categories/${e(categoryId)}`, { body, ...opts });
/** DELETE /plants/{plant_id}/categories/{category_id}: Delete a category nobody uses (soft delete). Roles: central, pctl, sadmin, vic. Caps: masters, pathway. */
export const deleteCategory = (plantId: string, categoryId: string, opts?: CallOptions): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/categories/${e(categoryId)}`, { ...opts });
/** GET /plants/{plant_id}/outcomes: Outcomes (levels, badges, certificates). Roles: @any. */
export const listOutcomes = (plantId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Outcome>> =>
  call<S.Page<S.Outcome>>("GET", `/plants/${e(plantId)}/outcomes`, { query, ...opts });
/** POST /plants/{plant_id}/outcomes: Add an outcome. Roles: central, pctl. Caps: masters. */
export const createOutcome = (plantId: string, body: S.OutcomeInput, opts?: CallOptions): Promise<S.Outcome> =>
  call<S.Outcome>("POST", `/plants/${e(plantId)}/outcomes`, { body, ...opts });
/** PATCH /plants/{plant_id}/outcomes/{outcome_id}: Change an outcome. Roles: central, pctl. Caps: masters. */
export const updateOutcome = (plantId: string, outcomeId: string, body: S.OutcomePatch, opts?: CallOptions): Promise<S.Outcome> =>
  call<S.Outcome>("PATCH", `/plants/${e(plantId)}/outcomes/${e(outcomeId)}`, { body, ...opts });
/** DELETE /plants/{plant_id}/outcomes/{outcome_id}: Delete an outcome (soft delete). Roles: central, pctl. Caps: masters. */
export const deleteOutcome = (plantId: string, outcomeId: string, opts?: CallOptions): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/outcomes/${e(outcomeId)}`, { ...opts });
/** GET /plants/{plant_id}/trigger-events: Re-train trigger events. Roles: @any. */
export const listTriggerEvents = (plantId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.TriggerEvent>> =>
  call<S.Page<S.TriggerEvent>>("GET", `/plants/${e(plantId)}/trigger-events`, { query, ...opts });
/** POST /plants/{plant_id}/trigger-events: Add a trigger event. Roles: central, pctl. Caps: masters. */
export const createTriggerEvent = (plantId: string, body: S.TriggerEventInput, opts?: CallOptions): Promise<S.TriggerEvent> =>
  call<S.TriggerEvent>("POST", `/plants/${e(plantId)}/trigger-events`, { body, ...opts });
/** PATCH /plants/{plant_id}/trigger-events/{trigger_event_id}: Change a trigger event. Roles: central, pctl. Caps: masters. */
export const updateTriggerEvent = (plantId: string, triggerEventId: string, body: S.TriggerEventPatch, opts?: CallOptions): Promise<S.TriggerEvent> =>
  call<S.TriggerEvent>("PATCH", `/plants/${e(plantId)}/trigger-events/${e(triggerEventId)}`, { body, ...opts });
/** DELETE /plants/{plant_id}/trigger-events/{trigger_event_id}: Delete a trigger event (soft delete). Roles: central, pctl. Caps: masters. */
export const deleteTriggerEvent = (plantId: string, triggerEventId: string, opts?: CallOptions): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/trigger-events/${e(triggerEventId)}`, { ...opts });
/** GET /plants/{plant_id}/stations: Stations of the plant (area master). Roles: @any. */
export const listStations = (plantId: string, query?: { shop_id?: string; group_name?: string; code?: string; include_retired?: boolean; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Station>> =>
  call<S.Page<S.Station>>("GET", `/plants/${e(plantId)}/stations`, { query, ...opts });
/** GET /plants/{plant_id}/stations/{station_id}: One station with its WIS steps. Roles: @any. */
export const getStation = (plantId: string, stationId: string, opts?: CallOptions): Promise<S.Station> =>
  call<S.Station>("GET", `/plants/${e(plantId)}/stations/${e(stationId)}`, { ...opts });
/** PUT /plants/{plant_id}/stations/{station_id}/wis-steps: Edit the WIS steps of a station (raises wis_rev). Roles: central, pctl. Caps: masters. */
export const setWisSteps = (plantId: string, stationId: string, body: S.WisStepsInput, opts?: CallOptions): Promise<S.Station> =>
  call<S.Station>("PUT", `/plants/${e(plantId)}/stations/${e(stationId)}/wis-steps`, { body, ...opts });
/** POST /plants/{plant_id}/station-change-requests: Add, edit or retire stations (configuration workflow). Roles: central, pctl, sadmin. Caps: masters. */
export const requestStationChange = (plantId: string, body: S.StationChangeRequestInput, opts?: CallOptions): Promise<S.ChangeResult> =>
  call<S.ChangeResult>("POST", `/plants/${e(plantId)}/station-change-requests`, { body, ...opts });
/** GET /plants/{plant_id}/catalogue-trainings: Standard training catalogue (adopt from it). Roles: @any. */
export const listCatalogueTrainings = (plantId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.CatalogueTraining>> =>
  call<S.Page<S.CatalogueTraining>>("GET", `/plants/${e(plantId)}/catalogue-trainings`, { query, ...opts });
/** GET /plants/{plant_id}/employees: Employees. Roles: @any. */
export const listEmployees = (plantId: string, query?: { shop_id?: string; category_id?: string; intake_batch_id?: string; emp_no?: string; q?: string; pending?: boolean; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Employee>> =>
  call<S.Page<S.Employee>>("GET", `/plants/${e(plantId)}/employees`, { query, ...opts });
/** POST /plants/{plant_id}/employees: Add an employee by hand. Roles: central, pctl, sadmin, cc, sup, lic, hr. Caps: people. */
export const createEmployee = (plantId: string, body: S.EmployeeInput, opts?: CallOptions): Promise<S.Employee> =>
  call<S.Employee>("POST", `/plants/${e(plantId)}/employees`, { body, ...opts });
/** GET /plants/{plant_id}/employees/{employee_id}: One employee. Roles: @any, self. */
export const getEmployee = (plantId: string, employeeId: string, opts?: CallOptions): Promise<S.Employee> =>
  call<S.Employee>("GET", `/plants/${e(plantId)}/employees/${e(employeeId)}`, { ...opts });
/** PATCH /plants/{plant_id}/employees/{employee_id}: Change name, category, shift or intake batch. Roles: central, pctl, sadmin, cc, sup, lic, hr. Caps: people. */
export const updateEmployee = (plantId: string, employeeId: string, body: S.EmployeePatch, opts?: CallOptions): Promise<S.Employee> =>
  call<S.Employee>("PATCH", `/plants/${e(plantId)}/employees/${e(employeeId)}`, { body, ...opts });
/** POST /plants/{plant_id}/employee-removals: Remove employees (soft delete). Roles: central, pctl, sadmin, cc, sup, lic, hr. Caps: people. */
export const removeEmployees = (plantId: string, body: S.EmployeeRemovalInput, opts?: CallOptions): Promise<void> =>
  call<void>("POST", `/plants/${e(plantId)}/employee-removals`, { body, ...opts });
/** POST /plants/{plant_id}/employee-moves: Move employees to an intake batch, or out of one. Roles: central, pctl, sadmin, cc, sup, lic, hr. Caps: people. */
export const moveEmployees = (plantId: string, body: S.EmployeeMoveInput, opts?: CallOptions): Promise<void> =>
  call<void>("POST", `/plants/${e(plantId)}/employee-moves`, { body, ...opts });
/** PUT /plants/{plant_id}/employee-overrides: Mark trainings done elsewhere or skipped for people (null clears). Roles: central, pctl, sadmin, cc, sup, lic, hr. Caps: people. */
export const setEmployeeOverrides = (plantId: string, body: S.OverrideBulkInput, opts?: CallOptions): Promise<void> =>
  call<void>("PUT", `/plants/${e(plantId)}/employee-overrides`, { body, ...opts });
/** POST /plants/{plant_id}/employees/{employee_id}/retrains: Mark trainings to be done again (re-train trigger). Roles: central, pctl, sadmin, cc, sup, lic, hr, mgr. Caps: people. */
export const markRetrain = (plantId: string, employeeId: string, body: S.RetrainInput, opts?: CallOptions): Promise<S.Employee> =>
  call<S.Employee>("POST", `/plants/${e(plantId)}/employees/${e(employeeId)}/retrains`, { body, ...opts });
/** GET /plants/{plant_id}/employees/{employee_id}/profile: HR details and history of one employee. Roles: @any, self. */
export const getEmployeeProfile = (plantId: string, employeeId: string, opts?: CallOptions): Promise<S.EmployeeProfile> =>
  call<S.EmployeeProfile>("GET", `/plants/${e(plantId)}/employees/${e(employeeId)}/profile`, { ...opts });
/** GET /plants/{plant_id}/employees/{employee_id}/photo: Photo of one employee. Roles: @any, self. */
export const getEmployeePhoto = (plantId: string, employeeId: string, opts?: CallOptions): Promise<Blob> =>
  call<Blob>("GET", `/plants/${e(plantId)}/employees/${e(employeeId)}/photo`, { blob: true, ...opts });
/** PUT /plants/{plant_id}/employees/{employee_id}/photo: Upload a new photo (stored on the file volume). Roles: central, pctl, sadmin, cc, sup, lic, hr. Caps: people. */
export const setEmployeePhoto = (plantId: string, employeeId: string, body: S.PhotoUpload, opts?: CallOptions): Promise<void> =>
  call<void>("PUT", `/plants/${e(plantId)}/employees/${e(employeeId)}/photo`, { body, form: true, ...opts });
/** GET /plants/{plant_id}/employees/{employee_id}/standing: Where a person stands on every training of their pathway. Roles: @any, self. */
export const getEmployeeStanding = (plantId: string, employeeId: string, opts?: CallOptions): Promise<S.Standing> =>
  call<S.Standing>("GET", `/plants/${e(plantId)}/employees/${e(employeeId)}/standing`, { ...opts });
/** POST /plants/{plant_id}/employee-imports: Upload people from a CSV or Excel file. Roles: central, pctl, sadmin, cc, sup, lic, hr. Caps: people. */
export const importEmployees = (plantId: string, body: {
    shop_id: string;
    file: Blob;
  }, opts?: CallOptions): Promise<S.EmployeeImportResult> =>
  call<S.EmployeeImportResult>("POST", `/plants/${e(plantId)}/employee-imports`, { body, form: true, ...opts });
/** GET /plants/{plant_id}/intake-batches: Intake batches (joining groups). Roles: @any. */
export const listIntakeBatches = (plantId: string, query?: { shop_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.IntakeBatch>> =>
  call<S.Page<S.IntakeBatch>>("GET", `/plants/${e(plantId)}/intake-batches`, { query, ...opts });
/** POST /plants/{plant_id}/intake-batches: Add an intake batch. Roles: central, pctl, sadmin, cc, sup, lic, hr. Caps: people. */
export const createIntakeBatch = (plantId: string, body: S.IntakeBatchInput, opts?: CallOptions): Promise<S.IntakeBatch> =>
  call<S.IntakeBatch>("POST", `/plants/${e(plantId)}/intake-batches`, { body, ...opts });
/** GET /plants/{plant_id}/trainings: Trainings with live and draft. Roles: @any. */
export const listTrainings = (plantId: string, query?: { shop_id?: string; state?: S.DocState; code?: string; live_only?: boolean; category_id?: string; main_head_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.TrainingDocument>> =>
  call<S.Page<S.TrainingDocument>>("GET", `/plants/${e(plantId)}/trainings`, { query, ...opts });
/** POST /plants/{plant_id}/trainings: Add a training (starts as a draft). Roles: central, pctl, vic, sadmin. Caps: trainings. */
export const createTraining = (plantId: string, body: S.TrainingCreate, opts?: CallOptions): Promise<S.TrainingDocument> =>
  call<S.TrainingDocument>("POST", `/plants/${e(plantId)}/trainings`, { body, ...opts });
/** GET /plants/{plant_id}/trainings/{training_id}: One training with live, draft and state. Roles: @any. */
export const getTraining = (plantId: string, trainingId: string, opts?: CallOptions): Promise<S.TrainingDocument> =>
  call<S.TrainingDocument>("GET", `/plants/${e(plantId)}/trainings/${e(trainingId)}`, { ...opts });
/** PUT /plants/{plant_id}/trainings/{training_id}/draft: Save the draft (creates it from live on first edit). Roles: central, pctl, vic, sadmin. Caps: trainings. */
export const saveTrainingDraft = (plantId: string, trainingId: string, body: S.TrainingContent, opts: CallOptions & { ifMatch: string }): Promise<S.TrainingDocument> =>
  call<S.TrainingDocument>("PUT", `/plants/${e(plantId)}/trainings/${e(trainingId)}/draft`, { body, ...opts });
/** DELETE /plants/{plant_id}/trainings/{training_id}/draft: Discard the draft (a never-live training is removed). Roles: central, pctl, vic, sadmin. Caps: trainings. */
export const discardTrainingDraft = (plantId: string, trainingId: string, opts: CallOptions & { ifMatch: string }): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/trainings/${e(trainingId)}/draft`, { ...opts });
/** POST /plants/{plant_id}/trainings/{training_id}/draft/restore: Bring back an earlier version as the draft. Roles: central, pctl, vic, sadmin. Caps: trainings. */
export const restoreTrainingVersion = (plantId: string, trainingId: string, body: S.RestoreInput, opts?: CallOptions): Promise<S.TrainingDocument> =>
  call<S.TrainingDocument>("POST", `/plants/${e(plantId)}/trainings/${e(trainingId)}/draft/restore`, { body, ...opts });
/** POST /plants/{plant_id}/trainings/{training_id}/closure: Start a Close change (a draft with closed true). Roles: central, pctl, vic, sadmin. Caps: trainings. */
export const closeTraining = (plantId: string, trainingId: string, opts?: CallOptions): Promise<S.TrainingDocument> =>
  call<S.TrainingDocument>("POST", `/plants/${e(plantId)}/trainings/${e(trainingId)}/closure`, { ...opts });
/** PUT /plants/{plant_id}/trainings/{training_id}/workflow: Set the result workflow and templates (not versioned, applies at once). Roles: central, pctl, sadmin, tm, vic. Caps: workflows, trainings. */
export const setTrainingWorkflow = (plantId: string, trainingId: string, body: S.TrainingWorkflowInput, opts?: CallOptions): Promise<S.TrainingDocument> =>
  call<S.TrainingDocument>("PUT", `/plants/${e(plantId)}/trainings/${e(trainingId)}/workflow`, { body, ...opts });
/** PUT /plants/{plant_id}/trainings/{training_id}/draft/categories/{category_id}: Add or remove a category on the training draft (from a pathway). Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const setTrainingCategory = (plantId: string, trainingId: string, categoryId: string, body: S.CategoryToggleInput, opts?: CallOptions): Promise<S.TrainingDocument> =>
  call<S.TrainingDocument>("PUT", `/plants/${e(plantId)}/trainings/${e(trainingId)}/draft/categories/${e(categoryId)}`, { body, ...opts });
/** POST /plants/{plant_id}/trainings/{training_id}/refresher: Make the refresher training of a training (returns the existing one if any). Roles: central, pctl, vic, sadmin, @evaluator, cc. Caps: trainings. */
export const createRefresherTraining = (plantId: string, trainingId: string, opts?: CallOptions): Promise<S.TrainingDocument> =>
  call<S.TrainingDocument>("POST", `/plants/${e(plantId)}/trainings/${e(trainingId)}/refresher`, { ...opts });
/** POST /plants/{plant_id}/trainings/{training_id}/refresher/sync: Copy changed parts of the main training into its refresher draft. Roles: central, pctl, vic, sadmin. Caps: trainings. */
export const syncRefresherTraining = (plantId: string, trainingId: string, opts?: CallOptions): Promise<S.TrainingDocument> =>
  call<S.TrainingDocument>("POST", `/plants/${e(plantId)}/trainings/${e(trainingId)}/refresher/sync`, { ...opts });
/** GET /plants/{plant_id}/trainings/{training_id}/versions: Version history. Roles: @any. */
export const listTrainingVersions = (plantId: string, trainingId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.VersionEntry>> =>
  call<S.Page<S.VersionEntry>>("GET", `/plants/${e(plantId)}/trainings/${e(trainingId)}/versions`, { query, ...opts });
/** GET /plants/{plant_id}/trainings/{training_id}/versions/{version}: One approved version (snapshot). Roles: @any. */
export const getTrainingVersion = (plantId: string, trainingId: string, version: string, opts?: CallOptions): Promise<S.TrainingContent> =>
  call<S.TrainingContent>("GET", `/plants/${e(plantId)}/trainings/${e(trainingId)}/versions/${e(version)}`, { ...opts });
/** GET /plants/{plant_id}/trainings/{training_id}/log-entries: Training log (who started, sent, approved, returned). Roles: @any. */
export const listTrainingLog = (plantId: string, trainingId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.LogEntry>> =>
  call<S.Page<S.LogEntry>>("GET", `/plants/${e(plantId)}/trainings/${e(trainingId)}/log-entries`, { query, ...opts });
/** GET /plants/{plant_id}/trainings/{training_id}/materials: Slide versions of a training. Roles: @any. */
export const listMaterials = (plantId: string, trainingId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.MaterialVersion>> =>
  call<S.Page<S.MaterialVersion>>("GET", `/plants/${e(plantId)}/trainings/${e(trainingId)}/materials`, { query, ...opts });
/** POST /plants/{plant_id}/trainings/{training_id}/materials: Upload slides as a new version (goes live with the training draft). Roles: central, pctl, vic, sadmin, ct. Caps: trainings. */
export const uploadMaterial = (plantId: string, trainingId: string, body: S.MaterialUpload, opts?: CallOptions): Promise<S.MaterialVersion> =>
  call<S.MaterialVersion>("POST", `/plants/${e(plantId)}/trainings/${e(trainingId)}/materials`, { body, form: true, ...opts });
/** GET /plants/{plant_id}/trainings/{training_id}/materials/{material_version}/file: Download one slide file. Roles: @any. */
export const downloadMaterial = (plantId: string, trainingId: string, materialVersion: string, opts?: CallOptions): Promise<Blob> =>
  call<Blob>("GET", `/plants/${e(plantId)}/trainings/${e(trainingId)}/materials/${e(materialVersion)}/file`, { blob: true, ...opts });
/** POST /plants/{plant_id}/training-submissions: Send one or more training drafts for approval (one request). Roles: central, pctl, vic, sadmin. Caps: trainings. */
export const submitTrainings = (plantId: string, body: S.TrainingSubmissionInput, opts?: CallOptions): Promise<S.ChangeResult> =>
  call<S.ChangeResult>("POST", `/plants/${e(plantId)}/training-submissions`, { body, ...opts });
/** GET /plants/{plant_id}/submission-previews: Parts, diff and approval steps a submit would create. Roles: @any. */
export const previewSubmission = (plantId: string, query: { kind: "training" | "pathway" | "paper" | "assessment" | "pathway_delete"; document_id: string[]; paper_id?: string[]; }, opts?: CallOptions): Promise<S.SubmissionPreview> =>
  call<S.SubmissionPreview>("GET", `/plants/${e(plantId)}/submission-previews`, { query, ...opts });
/** GET /plants/{plant_id}/shops/{shop_id}/main-heads: List sections (main heads) of a shop. Roles: @any. */
export const listMainHeads = (plantId: string, shopId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.MainHead>> =>
  call<S.Page<S.MainHead>>("GET", `/plants/${e(plantId)}/shops/${e(shopId)}/main-heads`, { query, ...opts });
/** PUT /plants/{plant_id}/shops/{shop_id}/main-heads: Replace the list sections of a shop. Roles: central, pctl, sadmin. Caps: sections. */
export const setMainHeads = (plantId: string, shopId: string, body: S.MainHeadsInput, opts?: CallOptions): Promise<S.MainHead[]> =>
  call<S.MainHead[]>("PUT", `/plants/${e(plantId)}/shops/${e(shopId)}/main-heads`, { body, ...opts });
/** GET /plants/{plant_id}/shops/{shop_id}/training-suggestions: Trainings the shop may want to add (Ideas). Roles: @any. */
export const listTrainingSuggestions = (plantId: string, shopId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.TrainingSuggestion>> =>
  call<S.Page<S.TrainingSuggestion>>("GET", `/plants/${e(plantId)}/shops/${e(shopId)}/training-suggestions`, { query, ...opts });
/** POST /plants/{plant_id}/shops/{shop_id}/dismissed-suggestions: Hide a suggestion for the shop. Roles: central, pctl, vic, sadmin. Caps: trainings. */
export const dismissSuggestion = (plantId: string, shopId: string, body: S.DismissInput, opts?: CallOptions): Promise<void> =>
  call<void>("POST", `/plants/${e(plantId)}/shops/${e(shopId)}/dismissed-suggestions`, { body, ...opts });
/** GET /plants/{plant_id}/pathways: Pathways with live and draft. Roles: @any. */
export const listPathways = (plantId: string, query?: { shop_id?: string; category_id?: string; state?: S.DocState; pathway_group_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.PathwayDocument>> =>
  call<S.Page<S.PathwayDocument>>("GET", `/plants/${e(plantId)}/pathways`, { query, ...opts });
/** POST /plants/{plant_id}/pathways: Start a pathway for a category (draft). Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const createPathway = (plantId: string, body: S.PathwayCreate, opts?: CallOptions): Promise<S.PathwayDocument> =>
  call<S.PathwayDocument>("POST", `/plants/${e(plantId)}/pathways`, { body, ...opts });
/** GET /plants/{plant_id}/pathways/{pathway_id}: One pathway. Roles: @any. */
export const getPathway = (plantId: string, pathwayId: string, opts?: CallOptions): Promise<S.PathwayDocument> =>
  call<S.PathwayDocument>("GET", `/plants/${e(plantId)}/pathways/${e(pathwayId)}`, { ...opts });
/** PATCH /plants/{plant_id}/pathways/{pathway_id}: Change the scope of a never-live pathway. Roles: central, pctl, sadmin. Caps: scope. */
export const rekeyPathway = (plantId: string, pathwayId: string, body: S.PathwayPatch, opts: CallOptions & { ifMatch: string }): Promise<S.PathwayDocument> =>
  call<S.PathwayDocument>("PATCH", `/plants/${e(plantId)}/pathways/${e(pathwayId)}`, { body, ...opts });
/** DELETE /plants/{plant_id}/pathways/{pathway_id}: Delete a pathway, or ask to (Deleting a pathway workflow). Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const deletePathway = (plantId: string, pathwayId: string, opts?: CallOptions): Promise<S.ChangeResult> =>
  call<S.ChangeResult>("DELETE", `/plants/${e(plantId)}/pathways/${e(pathwayId)}`, { ...opts });
/** PUT /plants/{plant_id}/pathways/{pathway_id}/draft: Save the pathway draft. Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const savePathwayDraft = (plantId: string, pathwayId: string, body: S.PathwayContent, opts: CallOptions & { ifMatch: string }): Promise<S.PathwayDocument> =>
  call<S.PathwayDocument>("PUT", `/plants/${e(plantId)}/pathways/${e(pathwayId)}/draft`, { body, ...opts });
/** DELETE /plants/{plant_id}/pathways/{pathway_id}/draft: Discard the draft (a never-live pathway is removed). Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const discardPathwayDraft = (plantId: string, pathwayId: string, opts: CallOptions & { ifMatch: string }): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/pathways/${e(pathwayId)}/draft`, { ...opts });
/** POST /plants/{plant_id}/pathways/{pathway_id}/draft/restore: Bring back an earlier version as the draft. Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const restorePathwayVersion = (plantId: string, pathwayId: string, body: S.RestoreInput, opts?: CallOptions): Promise<S.PathwayDocument> =>
  call<S.PathwayDocument>("POST", `/plants/${e(plantId)}/pathways/${e(pathwayId)}/draft/restore`, { body, ...opts });
/** POST /plants/{plant_id}/pathways/{pathway_id}/sequence-changes: Day, order or duration change: live at once as a minor version. Roles: central, pctl, vic, sadmin, cc, ct. Caps: pathway. */
export const changePathwaySequence = (plantId: string, pathwayId: string, body: S.SequenceChangeInput, opts: CallOptions & { ifMatch: string }): Promise<S.PathwayDocument> =>
  call<S.PathwayDocument>("POST", `/plants/${e(plantId)}/pathways/${e(pathwayId)}/sequence-changes`, { body, ...opts });
/** POST /plants/{plant_id}/pathways/{pathway_id}/submissions: Send the pathway draft (with new trainings and papers) for approval. Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const submitPathway = (plantId: string, pathwayId: string, body: S.PathwaySubmissionInput, opts?: CallOptions): Promise<S.ChangeResult> =>
  call<S.ChangeResult>("POST", `/plants/${e(plantId)}/pathways/${e(pathwayId)}/submissions`, { body, ...opts });
/** GET /plants/{plant_id}/pathways/{pathway_id}/versions: Version history. Roles: @any. */
export const listPathwayVersions = (plantId: string, pathwayId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.VersionEntry>> =>
  call<S.Page<S.VersionEntry>>("GET", `/plants/${e(plantId)}/pathways/${e(pathwayId)}/versions`, { query, ...opts });
/** GET /plants/{plant_id}/pathways/{pathway_id}/versions/{version}: One approved version (snapshot). Roles: @any. */
export const getPathwayVersion = (plantId: string, pathwayId: string, version: string, opts?: CallOptions): Promise<S.PathwayContent> =>
  call<S.PathwayContent>("GET", `/plants/${e(plantId)}/pathways/${e(pathwayId)}/versions/${e(version)}`, { ...opts });
/** PUT /plants/{plant_id}/pathways/{pathway_id}/group: Put a pathway in a pathway group, or none. Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const placePathway = (plantId: string, pathwayId: string, body: S.PathwayGroupPlacement, opts?: CallOptions): Promise<S.PathwayDocument> =>
  call<S.PathwayDocument>("PUT", `/plants/${e(plantId)}/pathways/${e(pathwayId)}/group`, { body, ...opts });
/** GET /plants/{plant_id}/pathways/{pathway_id}/copy-preview: Which trainings a target shop has for a copy. Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const previewPathwayCopy = (plantId: string, pathwayId: string, query: { shop_id: string; }, opts?: CallOptions): Promise<S.CopyPreview> =>
  call<S.CopyPreview>("GET", `/plants/${e(plantId)}/pathways/${e(pathwayId)}/copy-preview`, { query, ...opts });
/** POST /plants/{plant_id}/pathways/{pathway_id}/copies: Copy trainings, rules and journey into a new pathway draft. Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const copyPathway = (plantId: string, pathwayId: string, body: S.PathwayCopyInput, opts?: CallOptions): Promise<S.PathwayCopyResult> =>
  call<S.PathwayCopyResult>("POST", `/plants/${e(plantId)}/pathways/${e(pathwayId)}/copies`, { body, ...opts });
/** GET /plants/{plant_id}/pathway-summaries: One line per pathway for the list screen. Roles: @any. */
export const listPathwaySummaries = (plantId: string, query?: { shop_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.PathwaySummary>> =>
  call<S.Page<S.PathwaySummary>>("GET", `/plants/${e(plantId)}/pathway-summaries`, { query, ...opts });
/** GET /plants/{plant_id}/pathway-library: Live pathways of all shops to copy from. Roles: @any. */
export const listPathwayLibrary = (plantId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.LibraryEntry>> =>
  call<S.Page<S.LibraryEntry>>("GET", `/plants/${e(plantId)}/pathway-library`, { query, ...opts });
/** GET /plants/{plant_id}/pathway-groups: Pathway groups of a shop. Roles: @any. */
export const listPathwayGroups = (plantId: string, query?: { shop_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.PathwayGroup>> =>
  call<S.Page<S.PathwayGroup>>("GET", `/plants/${e(plantId)}/pathway-groups`, { query, ...opts });
/** POST /plants/{plant_id}/pathway-groups: Add a pathway group. Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const createPathwayGroup = (plantId: string, body: S.PathwayGroupInput, opts?: CallOptions): Promise<S.PathwayGroup> =>
  call<S.PathwayGroup>("POST", `/plants/${e(plantId)}/pathway-groups`, { body, ...opts });
/** PATCH /plants/{plant_id}/pathway-groups/{pathway_group_id}: Rename a pathway group. Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const renamePathwayGroup = (plantId: string, pathwayGroupId: string, body: S.PathwayGroupPatch, opts?: CallOptions): Promise<S.PathwayGroup> =>
  call<S.PathwayGroup>("PATCH", `/plants/${e(plantId)}/pathway-groups/${e(pathwayGroupId)}`, { body, ...opts });
/** DELETE /plants/{plant_id}/pathway-groups/{pathway_group_id}: Delete a pathway group (its pathways become ungrouped). Roles: central, pctl, vic, sadmin. Caps: pathway. */
export const deletePathwayGroup = (plantId: string, pathwayGroupId: string, opts?: CallOptions): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/pathway-groups/${e(pathwayGroupId)}`, { ...opts });
/** GET /plants/{plant_id}/missing-pathways: Deleted pathways whose people still need a pathway. Roles: @any. */
export const listMissingPathways = (plantId: string, query?: { shop_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.MissingPathway>> =>
  call<S.Page<S.MissingPathway>>("GET", `/plants/${e(plantId)}/missing-pathways`, { query, ...opts });
/** POST /plants/{plant_id}/missing-pathways/{missing_pathway_id}/assignments: Give people of a deleted pathway a category (and so a pathway). Roles: central, pctl, sadmin. Caps: scope. */
export const assignPathway = (plantId: string, missingPathwayId: string, body: S.MissingAssignmentInput, opts?: CallOptions): Promise<S.MissingPathway> =>
  call<S.MissingPathway>("POST", `/plants/${e(plantId)}/missing-pathways/${e(missingPathwayId)}/assignments`, { body, ...opts });
/** GET /plants/{plant_id}/gate-queue: People waiting at an Allocation or Decision gate, grouped. Roles: @any. */
export const listGateQueue = (plantId: string, query?: { shop_id?: string; mine?: boolean; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.GateQueueGroup>> =>
  call<S.Page<S.GateQueueGroup>>("GET", `/plants/${e(plantId)}/gate-queue`, { query, ...opts });
/** GET /plants/{plant_id}/gate-passes: Gate approvals given. Roles: @any. */
export const listGatePasses = (plantId: string, query?: { employee_id?: string; pathway_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.GatePass>> =>
  call<S.Page<S.GatePass>>("GET", `/plants/${e(plantId)}/gate-passes`, { query, ...opts });
/** POST /plants/{plant_id}/gate-passes: Move people past a gate stage. Roles: central, @gate_decider. */
export const approveGate = (plantId: string, body: S.GatePassInput, opts?: CallOptions): Promise<S.GatePass[]> =>
  call<S.GatePass[]>("POST", `/plants/${e(plantId)}/gate-passes`, { body, ...opts });
/** GET /plants/{plant_id}/papers: Question papers and checklists. Roles: @any. */
export const listPapers = (plantId: string, query?: { shop_id?: string; training_id?: string; assessment_id?: string; variant?: "first" | "refresher"; station_code?: string; state?: S.DocState; mine?: boolean; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.PaperDocument>> =>
  call<S.Page<S.PaperDocument>>("GET", `/plants/${e(plantId)}/papers`, { query, ...opts });
/** POST /plants/{plant_id}/papers: Start a paper (blank or copied from another). Roles: central, vic, sadmin, ct, cc, qic, sup, lic, hr. Caps: paper.classroom, paper.ojt, paper.l4, paper.wis, paper.refresher, paper.msta. */
export const startPaper = (plantId: string, body: S.PaperCreate, opts?: CallOptions): Promise<S.PaperDocument> =>
  call<S.PaperDocument>("POST", `/plants/${e(plantId)}/papers`, { body, ...opts });
/** GET /plants/{plant_id}/papers/{paper_id}: One paper with its answer key. Roles: central, vic, sadmin, ct, cc, qic, sup, lic, hr, central, ct, cc, sup, lic, @evaluator, mgr, tm, @step_holder. */
export const getPaper = (plantId: string, paperId: string, opts?: CallOptions): Promise<S.PaperDocument> =>
  call<S.PaperDocument>("GET", `/plants/${e(plantId)}/papers/${e(paperId)}`, { ...opts });
/** PUT /plants/{plant_id}/papers/{paper_id}/draft: Save the paper draft. Roles: central, vic, sadmin, ct, cc, qic, sup, lic, hr. Caps: paper.classroom, paper.ojt, paper.l4, paper.wis, paper.refresher, paper.msta. */
export const savePaperDraft = (plantId: string, paperId: string, body: S.PaperContent, opts: CallOptions & { ifMatch: string }): Promise<S.PaperDocument> =>
  call<S.PaperDocument>("PUT", `/plants/${e(plantId)}/papers/${e(paperId)}/draft`, { body, ...opts });
/** DELETE /plants/{plant_id}/papers/{paper_id}/draft: Discard the draft (a never-live paper is removed). Roles: central, vic, sadmin, ct, cc, qic, sup, lic, hr. Caps: paper.classroom, paper.ojt, paper.l4, paper.wis, paper.refresher, paper.msta. */
export const discardPaperDraft = (plantId: string, paperId: string, opts: CallOptions & { ifMatch: string }): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/papers/${e(paperId)}/draft`, { ...opts });
/** POST /plants/{plant_id}/papers/{paper_id}/draft/restore: Bring back an earlier version as the draft. Roles: central, vic, sadmin, ct, cc, qic, sup, lic, hr. Caps: paper.classroom, paper.ojt, paper.l4, paper.wis, paper.refresher, paper.msta. */
export const restorePaperVersion = (plantId: string, paperId: string, body: S.RestoreInput, opts?: CallOptions): Promise<S.PaperDocument> =>
  call<S.PaperDocument>("POST", `/plants/${e(plantId)}/papers/${e(paperId)}/draft/restore`, { body, ...opts });
/** GET /plants/{plant_id}/papers/{paper_id}/versions: Version history. Roles: central, vic, sadmin, ct, cc, qic, sup, lic, hr, central, ct, cc, sup, lic, @evaluator. */
export const listPaperVersions = (plantId: string, paperId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.VersionEntry>> =>
  call<S.Page<S.VersionEntry>>("GET", `/plants/${e(plantId)}/papers/${e(paperId)}/versions`, { query, ...opts });
/** POST /plants/{plant_id}/paper-submissions: Send one or more paper drafts for approval (one request). Roles: central, vic, sadmin, ct, cc, qic, sup, lic, hr. Caps: paper.classroom, paper.ojt, paper.l4, paper.wis, paper.refresher, paper.msta. */
export const submitPapers = (plantId: string, body: S.PaperSubmissionInput, opts?: CallOptions): Promise<S.ChangeResult> =>
  call<S.ChangeResult>("POST", `/plants/${e(plantId)}/paper-submissions`, { body, ...opts });
/** GET /plants/{plant_id}/paper-overview: Every paper a shop needs, with its status (Papers list). Roles: @any. */
export const listPaperOverview = (plantId: string, query?: { shop_id?: string; mine?: boolean; assessments?: boolean; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.PaperOverviewRow>> =>
  call<S.Page<S.PaperOverviewRow>>("GET", `/plants/${e(plantId)}/paper-overview`, { query, ...opts });
/** GET /plants/{plant_id}/paper-requests: Requests to write a missing paper. Roles: @any. */
export const listPaperRequests = (plantId: string, query?: { shop_id?: string; status?: "open" | "closed"; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.PaperRequest>> =>
  call<S.Page<S.PaperRequest>>("GET", `/plants/${e(plantId)}/paper-requests`, { query, ...opts });
/** POST /plants/{plant_id}/paper-requests: Ask the paper owners to write a missing paper (one open request per paper). Roles: central, sadmin, cc, ct, sup, lic, sic, @evaluator. */
export const requestPaper = (plantId: string, body: S.PaperRequestInput, opts?: CallOptions): Promise<S.PaperRequest> =>
  call<S.PaperRequest>("POST", `/plants/${e(plantId)}/paper-requests`, { body, ...opts });
/** GET /plants/{plant_id}/assessments: Employee assessments. Roles: @any. */
export const listAssessments = (plantId: string, query?: { shop_id?: string; state?: S.DocState; code?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.AssessmentDocument>> =>
  call<S.Page<S.AssessmentDocument>>("GET", `/plants/${e(plantId)}/assessments`, { query, ...opts });
/** POST /plants/{plant_id}/assessments: Add an assessment (draft). Roles: central, pctl, vic, sadmin. Caps: trainings. */
export const createAssessment = (plantId: string, body: S.AssessmentCreate, opts?: CallOptions): Promise<S.AssessmentDocument> =>
  call<S.AssessmentDocument>("POST", `/plants/${e(plantId)}/assessments`, { body, ...opts });
/** GET /plants/{plant_id}/assessments/{assessment_id}: One assessment. Roles: @any. */
export const getAssessment = (plantId: string, assessmentId: string, opts?: CallOptions): Promise<S.AssessmentDocument> =>
  call<S.AssessmentDocument>("GET", `/plants/${e(plantId)}/assessments/${e(assessmentId)}`, { ...opts });
/** PUT /plants/{plant_id}/assessments/{assessment_id}/draft: Save the assessment draft. Roles: central, pctl, vic, sadmin. Caps: trainings. */
export const saveAssessmentDraft = (plantId: string, assessmentId: string, body: S.AssessmentContent, opts: CallOptions & { ifMatch: string }): Promise<S.AssessmentDocument> =>
  call<S.AssessmentDocument>("PUT", `/plants/${e(plantId)}/assessments/${e(assessmentId)}/draft`, { body, ...opts });
/** DELETE /plants/{plant_id}/assessments/{assessment_id}/draft: Discard the draft. Roles: central, pctl, vic, sadmin. Caps: trainings. */
export const discardAssessmentDraft = (plantId: string, assessmentId: string, opts: CallOptions & { ifMatch: string }): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/assessments/${e(assessmentId)}/draft`, { ...opts });
/** POST /plants/{plant_id}/assessments/{assessment_id}/submissions: Send the draft through the configuration workflow (live at once without one). Roles: central, pctl, vic, sadmin. Caps: trainings. */
export const publishAssessment = (plantId: string, assessmentId: string, body: S.SubmissionInput, opts?: CallOptions): Promise<S.ChangeResult> =>
  call<S.ChangeResult>("POST", `/plants/${e(plantId)}/assessments/${e(assessmentId)}/submissions`, { body, ...opts });
/** GET /plants/{plant_id}/assessment-runs: Runs (groups sitting an assessment). Roles: @any. */
export const listAssessmentRuns = (plantId: string, query?: { shop_id?: string; assessment_id?: string; employee_id?: string; open?: boolean; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.AssessmentRun>> =>
  call<S.Page<S.AssessmentRun>>("GET", `/plants/${e(plantId)}/assessment-runs`, { query, ...opts });
/** POST /plants/{plant_id}/assessment-runs: Start a run from the live version (OK/NG sheet copied in). Roles: central, sadmin, cc, ct, sup, lic, sic, @evaluator. */
export const startAssessmentRun = (plantId: string, body: S.AssessmentRunCreate, opts?: CallOptions): Promise<S.AssessmentRun> =>
  call<S.AssessmentRun>("POST", `/plants/${e(plantId)}/assessment-runs`, { body, ...opts });
/** GET /plants/{plant_id}/assessment-runs/{run_id}: One run with its scores. Roles: @any. */
export const getAssessmentRun = (plantId: string, runId: string, opts?: CallOptions): Promise<S.AssessmentRun> =>
  call<S.AssessmentRun>("GET", `/plants/${e(plantId)}/assessment-runs/${e(runId)}`, { ...opts });
/** PUT /plants/{plant_id}/assessment-runs/{run_id}/scores/{employee_id}/{test_index}: Enter a person's score for a test, or mark absent. Roles: central, ct, cc, sup, lic, @evaluator. */
export const setAssessmentScore = (plantId: string, runId: string, employeeId: string, testIndex: string, body: S.Entry, opts?: CallOptions): Promise<S.AssessmentRun> =>
  call<S.AssessmentRun>("PUT", `/plants/${e(plantId)}/assessment-runs/${e(runId)}/scores/${e(employeeId)}/${e(testIndex)}`, { body, ...opts });
/** DELETE /plants/{plant_id}/assessment-runs/{run_id}/scores/{employee_id}/{test_index}: Clear a score so the person can sit the test again. Roles: central, ct, cc, sup, lic, @evaluator. */
export const reopenAssessmentScore = (plantId: string, runId: string, employeeId: string, testIndex: string, opts?: CallOptions): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/assessment-runs/${e(runId)}/scores/${e(employeeId)}/${e(testIndex)}`, { ...opts });
/** POST /plants/{plant_id}/assessment-runs/{run_id}/exam-sessions: Open the current test in the app (paper snapshot taken). Roles: central, ct, cc, sup, lic, @evaluator. */
export const openAssessmentSession = (plantId: string, runId: string, body: S.ExamSessionCreate, opts?: CallOptions): Promise<S.ExamSession> =>
  call<S.ExamSession>("POST", `/plants/${e(plantId)}/assessment-runs/${e(runId)}/exam-sessions`, { body, ...opts });
/** POST /plants/{plant_id}/assessment-runs/{run_id}/finished-tests: End the current test; listed people count as absent. Roles: central, ct, cc, sup, lic, @evaluator. */
export const finishAssessmentTest = (plantId: string, runId: string, body: S.FinishTestInput, opts?: CallOptions): Promise<S.AssessmentRun> =>
  call<S.AssessmentRun>("POST", `/plants/${e(plantId)}/assessment-runs/${e(runId)}/finished-tests`, { body, ...opts });
/** POST /plants/{plant_id}/assessment-runs/{run_id}/result-approvals: Send results for approval (final at once with no approver roles). Roles: central, ct, cc, sup, lic, @evaluator. */
export const sendAssessmentResults = (plantId: string, runId: string, opts?: CallOptions): Promise<S.AssessmentRun> =>
  call<S.AssessmentRun>("POST", `/plants/${e(plantId)}/assessment-runs/${e(runId)}/result-approvals`, { ...opts });
/** POST /plants/{plant_id}/assessment-runs/{run_id}/result-approvals/approve: The pending approver signs; the last makes results final. Roles: central, @step_holder. */
export const approveAssessmentResults = (plantId: string, runId: string, body: S.ApproveInput, opts?: CallOptions): Promise<S.AssessmentRun> =>
  call<S.AssessmentRun>("POST", `/plants/${e(plantId)}/assessment-runs/${e(runId)}/result-approvals/approve`, { body, ...opts });
/** GET /plants/{plant_id}/batches: Training batches. Roles: @any. */
export const listBatches = (plantId: string, query?: { shop_id?: string; training_id?: string; employee_id?: string; status?: "planned" | "pre_test_open" | "training" | "test_open" | "scoring" | "approval" | "done" | "cancelled"; from?: string; to?: string; evaluator_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Batch>> =>
  call<S.Page<S.Batch>>("GET", `/plants/${e(plantId)}/batches`, { query, ...opts });
/** POST /plants/{plant_id}/batches: Form a batch. Roles: central, sadmin, cc, ct, sup, lic, sic, @evaluator. */
export const createBatch = (plantId: string, body: S.BatchCreate, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("POST", `/plants/${e(plantId)}/batches`, { body, ...opts });
/** GET /plants/{plant_id}/batches/{batch_id}: One batch. Roles: @any. */
export const getBatch = (plantId: string, batchId: string, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("GET", `/plants/${e(plantId)}/batches/${e(batchId)}`, { ...opts });
/** PATCH /plants/{plant_id}/batches/{batch_id}: Change name, date, shift, venue or evaluator. Roles: central, sadmin, cc, ct, sup, lic, sic, @evaluator. */
export const updateBatch = (plantId: string, batchId: string, body: S.BatchPatch, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("PATCH", `/plants/${e(plantId)}/batches/${e(batchId)}`, { body, ...opts });
/** POST /plants/{plant_id}/batches/{batch_id}/members: Add people to a batch. Roles: central, sadmin, cc, ct, sup, lic, sic, @evaluator. */
export const addBatchMembers = (plantId: string, batchId: string, body: S.MembersInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("POST", `/plants/${e(plantId)}/batches/${e(batchId)}/members`, { body, ...opts });
/** PATCH /plants/{plant_id}/batches/{batch_id}/members/{employee_id}: Set a trainee's OJT station or check note. Roles: central, ct, cc, sup, lic, @evaluator. */
export const updateBatchMember = (plantId: string, batchId: string, employeeId: string, body: S.BatchMemberPatch, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("PATCH", `/plants/${e(plantId)}/batches/${e(batchId)}/members/${e(employeeId)}`, { body, ...opts });
/** DELETE /plants/{plant_id}/batches/{batch_id}/members/{employee_id}: Remove a person from a batch. Roles: central, sadmin, cc, ct, sup, lic, sic, @evaluator. */
export const removeBatchMember = (plantId: string, batchId: string, employeeId: string, opts?: CallOptions): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/batches/${e(batchId)}/members/${e(employeeId)}`, { ...opts });
/** POST /plants/{plant_id}/batches/{batch_id}/absentee-moves: Move everyone with no result to a new batch of the same training. Roles: central, sadmin, cc, ct, sup, lic, sic, @evaluator. */
export const moveAbsentees = (plantId: string, batchId: string, body: S.AbsenteeMoveInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("POST", `/plants/${e(plantId)}/batches/${e(batchId)}/absentee-moves`, { body, ...opts });
/** PUT /plants/{plant_id}/batches/{batch_id}/plan: Set batch days, their dates and which sub-topics are taught when. Roles: central, sadmin, cc, ct, sup, lic, sic, @evaluator. */
export const setBatchPlan = (plantId: string, batchId: string, body: S.BatchPlanInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("PUT", `/plants/${e(plantId)}/batches/${e(batchId)}/plan`, { body, ...opts });
/** PUT /plants/{plant_id}/batches/{batch_id}/tests: Set the planned tests and what decides the result (held tests stay). Roles: central, sadmin, cc, ct, sup, lic, sic, @evaluator. */
export const setBatchTests = (plantId: string, batchId: string, body: S.BatchTestsInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("PUT", `/plants/${e(plantId)}/batches/${e(batchId)}/tests`, { body, ...opts });
/** PUT /plants/{plant_id}/batches/{batch_id}/delivered-topics: Tick the sub-topics taught. Roles: central, ct, cc, sup, lic, @evaluator. */
export const setDeliveredTopics = (plantId: string, batchId: string, body: S.DeliveredTopicsInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("PUT", `/plants/${e(plantId)}/batches/${e(batchId)}/delivered-topics`, { body, ...opts });
/** POST /plants/{plant_id}/batches/{batch_id}/status-changes: Move the batch on: pre-test entered, station checks started, marks entered. Roles: central, ct, cc, sup, lic, @evaluator. */
export const changeBatchStatus = (plantId: string, batchId: string, body: S.StatusChangeInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("POST", `/plants/${e(plantId)}/batches/${e(batchId)}/status-changes`, { body, ...opts });
/** POST /plants/{plant_id}/batches/{batch_id}/cancellation: Cancel a batch before it is done (reason required). */
export const cancelBatch = (plantId: string, batchId: string, body: { reason: string }, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("POST", `/plants/${e(plantId)}/batches/${e(batchId)}/cancellation`, { body, ...opts });
/** DELETE /plants/{plant_id}/batches/{batch_id}: Delete a batch that has not started (no marks, tests or results). */
export const deleteBatch = (plantId: string, batchId: string, opts?: CallOptions): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/batches/${e(batchId)}`, { ...opts });
/** POST /plants/{plant_id}/batches/{batch_id}/start-requests: Send a returned batch again for the Forming a batch approval. Roles: central, sadmin, cc, ct, sup, lic, sic, @evaluator. */
export const requestBatchStart = (plantId: string, batchId: string, opts?: CallOptions): Promise<S.ChangeResult> =>
  call<S.ChangeResult>("POST", `/plants/${e(plantId)}/batches/${e(batchId)}/start-requests`, { ...opts });
/** POST /plants/{plant_id}/batches/{batch_id}/exam-sessions: Open the pre-test or the current test. Roles: central, ct, cc, sup, lic, @evaluator. */
export const openBatchSession = (plantId: string, batchId: string, body: S.ExamSessionCreate, opts?: CallOptions): Promise<S.ExamSession> =>
  call<S.ExamSession>("POST", `/plants/${e(plantId)}/batches/${e(batchId)}/exam-sessions`, { body, ...opts });
/** POST /plants/{plant_id}/batches/{batch_id}/taken-tests: Save the current test (absent = 0) and move to the next test or to scoring. Roles: central, ct, cc, sup, lic, @evaluator. */
export const saveBatchTest = (plantId: string, batchId: string, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("POST", `/plants/${e(plantId)}/batches/${e(batchId)}/taken-tests`, { ...opts });
/** PUT /plants/{plant_id}/batches/{batch_id}/manual-scores/{employee_id}: Type a trainee's score (pre-test or test); null clears. Roles: central, ct, cc, sup, lic, @evaluator. */
export const setManualScore = (plantId: string, batchId: string, employeeId: string, body: S.ManualScoreInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("PUT", `/plants/${e(plantId)}/batches/${e(batchId)}/manual-scores/${e(employeeId)}`, { body, ...opts });
/** PUT /plants/{plant_id}/batches/{batch_id}/manual-scores/{employee_id}/subtopics/{subtopic_key}: Type one sub-topic score; the result is the average. Roles: central, ct, cc, sup, lic, @evaluator. */
export const setManualSubtopicScore = (plantId: string, batchId: string, employeeId: string, subtopicKey: string, body: S.SubtopicScoreInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("PUT", `/plants/${e(plantId)}/batches/${e(batchId)}/manual-scores/${e(employeeId)}/subtopics/${e(subtopicKey)}`, { body, ...opts });
/** PUT /plants/{plant_id}/batches/{batch_id}/checks/{employee_id}/{point_key}: Mark one OK/NG point or checklist step. Roles: central, ct, cc, sup, lic, @evaluator. */
export const setCheck = (plantId: string, batchId: string, employeeId: string, pointKey: string, body: S.CheckInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("PUT", `/plants/${e(plantId)}/batches/${e(batchId)}/checks/${e(employeeId)}/${e(pointKey)}`, { body, ...opts });
/** POST /plants/{plant_id}/batches/{batch_id}/score-imports: Upload marks from an Excel sheet (paper or screen tests). Roles: central, ct, cc, sup, lic, @evaluator. */
export const importBatchScores = (plantId: string, batchId: string, body: S.FileUpload, opts?: CallOptions): Promise<S.ScoreImportResult> =>
  call<S.ScoreImportResult>("POST", `/plants/${e(plantId)}/batches/${e(batchId)}/score-imports`, { body, form: true, ...opts });
/** POST /plants/{plant_id}/batches/{batch_id}/retests: Open a retest for some trainees (earlier attempt kept). Roles: central, ct, cc, sup, lic, @evaluator. */
export const retestBatchMembers = (plantId: string, batchId: string, body: S.RetestInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("POST", `/plants/${e(plantId)}/batches/${e(batchId)}/retests`, { body, ...opts });
/** POST /plants/{plant_id}/batches/{batch_id}/result-approvals: Save the last test and send results for approval (final at once with no result workflow). Roles: central, ct, cc, sup, lic, @evaluator. */
export const sendBatchResults = (plantId: string, batchId: string, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("POST", `/plants/${e(plantId)}/batches/${e(batchId)}/result-approvals`, { ...opts });
/** POST /plants/{plant_id}/batches/{batch_id}/result-approvals/approve: Sign the pending result step; the last one makes results final. Roles: central, @step_holder. */
export const approveBatchResults = (plantId: string, batchId: string, body: S.ApproveInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("POST", `/plants/${e(plantId)}/batches/${e(batchId)}/result-approvals/approve`, { body, ...opts });
/** POST /plants/{plant_id}/batches/{batch_id}/second-tests: Approver orders a second test for those who did not pass (once). Roles: central, @step_holder. */
export const orderSecondTest = (plantId: string, batchId: string, body: S.NoteInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("POST", `/plants/${e(plantId)}/batches/${e(batchId)}/second-tests`, { body, ...opts });
/** PUT /plants/{plant_id}/batches/{batch_id}/decisions/{employee_id}: Record the deciding role's choice for a trainee out of attempts. Roles: central, @step_holder, mgr, sup. */
export const decideTrainee = (plantId: string, batchId: string, employeeId: string, body: S.DecisionInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("PUT", `/plants/${e(plantId)}/batches/${e(batchId)}/decisions/${e(employeeId)}`, { body, ...opts });
/** POST /plants/{plant_id}/retrain-batches: Form a re-training batch for people due (focus from the failed sub-topics). Roles: central, sadmin, cc, ct, sup, lic, sic, @evaluator. */
export const formRetrainBatch = (plantId: string, body: S.RetrainBatchInput, opts?: CallOptions): Promise<S.Batch> =>
  call<S.Batch>("POST", `/plants/${e(plantId)}/retrain-batches`, { body, ...opts });
/** GET /plants/{plant_id}/results: Approved results. Roles: @any, self. */
export const listResults = (plantId: string, query?: { shop_id?: string; employee_id?: string; training_id?: string; batch_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Result>> =>
  call<S.Page<S.Result>>("GET", `/plants/${e(plantId)}/results`, { query, ...opts });
/** GET /plants/{plant_id}/retrain-due: People due a re-training after a failed result. Roles: @any. */
export const listRetrainDue = (plantId: string, query?: { shop_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.RetrainDue>> =>
  call<S.Page<S.RetrainDue>>("GET", `/plants/${e(plantId)}/retrain-due`, { query, ...opts });
/** GET /plants/{plant_id}/refreshers-due: Refresher groups due. Roles: @any. */
export const listRefreshersDue = (plantId: string, query?: { shop_id?: string; until?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.RefresherDue>> =>
  call<S.Page<S.RefresherDue>>("GET", `/plants/${e(plantId)}/refreshers-due`, { query, ...opts });
/** GET /plants/{plant_id}/waiting-lists: People waiting for each training (eligible, not in a batch). Roles: @any. */
export const listWaitingLists = (plantId: string, query?: { shop_id?: string; training_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.WaitingList>> =>
  call<S.Page<S.WaitingList>>("GET", `/plants/${e(plantId)}/waiting-lists`, { query, ...opts });
/** GET /plants/{plant_id}/exam-sessions/{session_id}: One exam session with the server clock. Roles: self, ct, cc, sup, lic, @evaluator, central. */
export const getExamSession = (plantId: string, sessionId: string, opts?: CallOptions): Promise<S.ExamSession> =>
  call<S.ExamSession>("GET", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}`, { ...opts });
/** POST /plants/{plant_id}/exam-sessions/{session_id}/close: Close the session; anyone still answering is submitted. Roles: central, ct, cc, sup, lic, @evaluator. */
export const closeExamSession = (plantId: string, sessionId: string, opts?: CallOptions): Promise<S.ExamSession> =>
  call<S.ExamSession>("POST", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/close`, { ...opts });
/** GET /plants/{plant_id}/exam-sessions/{session_id}/join-code: QR join token for trainee devices. Roles: central, ct, cc, sup, lic, @evaluator. */
export const getJoinCode = (plantId: string, sessionId: string, opts?: CallOptions): Promise<S.JoinCode> =>
  call<S.JoinCode>("GET", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/join-code`, { ...opts });
/** POST /plants/{plant_id}/exam-sessions/{session_id}/sign-in-codes: One-time sign-in codes for the trainer's Test monitor. Roles: central, ct, cc, sup, lic, @evaluator. */
export const issueSignInCodes = (plantId: string, sessionId: string, body?: S.SignInCodesRequest, opts?: CallOptions): Promise<S.SignInCodes> =>
  call<S.SignInCodes>("POST", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/sign-in-codes`, { body, ...opts });
/** GET /plants/{plant_id}/exam-sessions/{session_id}/attempts: Live view of every attempt (test monitor). Roles: central, ct, cc, sup, lic, @evaluator. */
export const listAttempts = (plantId: string, sessionId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.AttemptSummary>> =>
  call<S.Page<S.AttemptSummary>>("GET", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/attempts`, { query, ...opts });
/** POST /plants/{plant_id}/exam-sessions/{session_id}/attempts: Start or resume the caller's attempt; the server clock starts here. Roles: self, ct, cc, sup, lic, @evaluator. */
export const startAttempt = (plantId: string, sessionId: string, body: S.AttemptStart, opts?: CallOptions): Promise<S.Attempt> =>
  call<S.Attempt>("POST", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/attempts`, { body, ...opts });
/** GET /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}: Read an attempt (resume, remaining time). Roles: self, ct, cc, sup, lic, @evaluator. */
export const getAttempt = (plantId: string, sessionId: string, attemptId: string, opts?: CallOptions): Promise<S.Attempt> =>
  call<S.Attempt>("GET", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/attempts/${e(attemptId)}`, { ...opts });
/** PUT /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/answers/{question_key}: Save one answer. Roles: self, ct, cc, sup, lic, @evaluator. */
export const saveAnswer = (plantId: string, sessionId: string, attemptId: string, questionKey: string, body: S.AnswerInput, opts: CallOptions & { idempotencyKey: string }): Promise<S.SavedAnswer> =>
  call<S.SavedAnswer>("PUT", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/attempts/${e(attemptId)}/answers/${e(questionKey)}`, { body, ...opts });
/** POST /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/submit: Submit the attempt. Roles: self, ct, cc, sup, lic, @evaluator. */
export const submitAttempt = (plantId: string, sessionId: string, attemptId: string, body: S.AttemptSubmitInput, opts: CallOptions & { idempotencyKey: string }): Promise<S.AttemptReceipt> =>
  call<S.AttemptReceipt>("POST", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/attempts/${e(attemptId)}/submit`, { body, ...opts });
/** GET /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/result: Score of a submitted attempt (server scored). Roles: central, ct, cc, sup, lic, @evaluator, self. */
export const getAttemptResult = (plantId: string, sessionId: string, attemptId: string, opts?: CallOptions): Promise<S.AttemptResult> =>
  call<S.AttemptResult>("GET", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/attempts/${e(attemptId)}/result`, { ...opts });
/** PUT /plants/{plant_id}/exam-sessions/{session_id}/attempts/{attempt_id}/answers/{question_key}/marks: Evaluator marks a written answer or overrides app marks (null = back to app marks). Roles: central, ct, cc, sup, lic, @evaluator. */
export const setAnswerMarks = (plantId: string, sessionId: string, attemptId: string, questionKey: string, body: S.MarksInput, opts?: CallOptions): Promise<S.AttemptResult> =>
  call<S.AttemptResult>("PUT", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/attempts/${e(attemptId)}/answers/${e(questionKey)}/marks`, { body, ...opts });
/** GET /plants/{plant_id}/approval-requests: Approval queue. Roles: @any. */
export const listApprovalRequests = (plantId: string, query?: { shop_id?: string; status?: "pending" | "approved" | "sent-back" | "withdrawn"; kind?: "training" | "pathway" | "paper" | "workflow" | "batch" | "employee" | "pathway_delete" | "assessment" | "area" | "level"; waiting_for_me?: boolean; submitted_by_me?: boolean; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.ApprovalRequest>> =>
  call<S.Page<S.ApprovalRequest>>("GET", `/plants/${e(plantId)}/approval-requests`, { query, ...opts });
/** GET /plants/{plant_id}/approval-requests/{request_id}: One request with diff, steps and comments. Roles: @any. */
export const getApprovalRequest = (plantId: string, requestId: string, opts?: CallOptions): Promise<S.ApprovalRequest> =>
  call<S.ApprovalRequest>("GET", `/plants/${e(plantId)}/approval-requests/${e(requestId)}`, { ...opts });
/** POST /plants/{plant_id}/approval-requests/{request_id}/approve: Sign the current step; the last step makes every part live. Roles: central, @step_holder. */
export const approveRequest = (plantId: string, requestId: string, body: S.ApproveInput, opts?: CallOptions): Promise<S.ApprovalRequest> =>
  call<S.ApprovalRequest>("POST", `/plants/${e(plantId)}/approval-requests/${e(requestId)}/approve`, { body, ...opts });
/** POST /plants/{plant_id}/approval-requests/{request_id}/send-back: Return the request with a note (to the sender or the step before). Roles: central, @step_holder. */
export const sendBackRequest = (plantId: string, requestId: string, body: S.NoteInput, opts?: CallOptions): Promise<S.ApprovalRequest> =>
  call<S.ApprovalRequest>("POST", `/plants/${e(plantId)}/approval-requests/${e(requestId)}/send-back`, { body, ...opts });
/** POST /plants/{plant_id}/approval-requests/{request_id}/withdraw: The sender withdraws a pending request. Roles: @any. */
export const withdrawRequest = (plantId: string, requestId: string, opts?: CallOptions): Promise<S.ApprovalRequest> =>
  call<S.ApprovalRequest>("POST", `/plants/${e(plantId)}/approval-requests/${e(requestId)}/withdraw`, { ...opts });
/** POST /plants/{plant_id}/approval-requests/{request_id}/comments: Add a comment. Roles: @any. */
export const commentRequest = (plantId: string, requestId: string, body: S.CommentInput, opts?: CallOptions): Promise<S.Comment> =>
  call<S.Comment>("POST", `/plants/${e(plantId)}/approval-requests/${e(requestId)}/comments`, { body, ...opts });
/** GET /plants/{plant_id}/workflows: Approval workflows and templates. Roles: @any. */
export const listWorkflows = (plantId: string, query?: { shop_id?: string; use?: "pathway" | "configuration" | "content" | "paper" | "batch" | "employee" | "pathway_delete" | "stage"; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Workflow>> =>
  call<S.Page<S.Workflow>>("GET", `/plants/${e(plantId)}/workflows`, { query, ...opts });
/** POST /plants/{plant_id}/workflows: Add a workflow (test templates). Roles: central, pctl, sadmin, tm. Caps: workflows. */
export const createWorkflow = (plantId: string, body: S.WorkflowInput, opts?: CallOptions): Promise<S.Workflow> =>
  call<S.Workflow>("POST", `/plants/${e(plantId)}/workflows`, { body, ...opts });
/** GET /plants/{plant_id}/workflows/{workflow_id}: One workflow. Roles: @any. */
export const getWorkflow = (plantId: string, workflowId: string, opts?: CallOptions): Promise<S.Workflow> =>
  call<S.Workflow>("GET", `/plants/${e(plantId)}/workflows/${e(workflowId)}`, { ...opts });
/** PUT /plants/{plant_id}/workflows/{workflow_id}: Replace a workflow (live at once, kept in history). Roles: central, pctl, sadmin, tm. Caps: workflows. */
export const saveWorkflow = (plantId: string, workflowId: string, body: S.WorkflowInput, opts?: CallOptions): Promise<S.Workflow> =>
  call<S.Workflow>("PUT", `/plants/${e(plantId)}/workflows/${e(workflowId)}`, { body, ...opts });
/** DELETE /plants/{plant_id}/workflows/{workflow_id}: Delete a workflow template (soft delete). Roles: central, pctl, sadmin, tm. Caps: workflows. */
export const deleteWorkflow = (plantId: string, workflowId: string, opts?: CallOptions): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/workflows/${e(workflowId)}`, { ...opts });
/** PUT /plants/{plant_id}/shops/{shop_id}/single-workflows/{use}: Get the shop's own workflow for a use, creating an empty one if missing. Roles: central, pctl, sadmin, tm. Caps: workflows. */
export const ensureShopWorkflow = (plantId: string, shopId: string, use: string, opts?: CallOptions): Promise<S.Workflow> =>
  call<S.Workflow>("PUT", `/plants/${e(plantId)}/shops/${e(shopId)}/single-workflows/${e(use)}`, { ...opts });
/** GET /plants/{plant_id}/shops/{shop_id}/workflow-setup: Which screens of a shop need approval. Roles: @any. */
export const getWorkflowSetup = (plantId: string, shopId: string, opts?: CallOptions): Promise<S.WorkflowSetup> =>
  call<S.WorkflowSetup>("GET", `/plants/${e(plantId)}/shops/${e(shopId)}/workflow-setup`, { ...opts });
/** PUT /plants/{plant_id}/shops/{shop_id}/workflow-setup: Set which screens of a shop need approval. Roles: central, pctl, sadmin, tm. Caps: workflows. */
export const setWorkflowSetup = (plantId: string, shopId: string, body: S.WorkflowSetup, opts?: CallOptions): Promise<S.WorkflowSetup> =>
  call<S.WorkflowSetup>("PUT", `/plants/${e(plantId)}/shops/${e(shopId)}/workflow-setup`, { body, ...opts });
/** GET /plants/{plant_id}/shops/{shop_id}/refresher-flow: The shop's refresher workflow. Roles: @any. */
export const getRefresherFlow = (plantId: string, shopId: string, opts?: CallOptions): Promise<S.RefresherFlow> =>
  call<S.RefresherFlow>("GET", `/plants/${e(plantId)}/shops/${e(shopId)}/refresher-flow`, { ...opts });
/** PUT /plants/{plant_id}/shops/{shop_id}/refresher-flow: Set the shop's refresher workflow. Roles: central, pctl, sadmin, tm. Caps: workflows. */
export const setRefresherFlow = (plantId: string, shopId: string, body: S.RefresherFlow, opts?: CallOptions): Promise<S.RefresherFlow> =>
  call<S.RefresherFlow>("PUT", `/plants/${e(plantId)}/shops/${e(shopId)}/refresher-flow`, { body, ...opts });
/** DELETE /plants/{plant_id}/shops/{shop_id}/refresher-flow: Turn the refresher workflow off (open tasks are dropped). Roles: central, pctl, sadmin, tm. Caps: workflows. */
export const deleteRefresherFlow = (plantId: string, shopId: string, opts?: CallOptions): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/shops/${e(shopId)}/refresher-flow`, { ...opts });
/** GET /plants/{plant_id}/refresher-tasks: Refresher tasks (check for updates, form the batch). Roles: @any. */
export const listRefresherTasks = (plantId: string, query?: { shop_id?: string; mine?: boolean; status?: "open" | "done" | "auto"; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.RefresherTask>> =>
  call<S.Page<S.RefresherTask>>("GET", `/plants/${e(plantId)}/refresher-tasks`, { query, ...opts });
/** POST /plants/{plant_id}/refresher-tasks/{task_id}/review: Mark the refresher training checked (no changes, or changed). Roles: @any. */
export const reviewRefresherTask = (plantId: string, taskId: string, body: S.ApproveInput, opts?: CallOptions): Promise<S.RefresherTask> =>
  call<S.RefresherTask>("POST", `/plants/${e(plantId)}/refresher-tasks/${e(taskId)}/review`, { body, ...opts });
/** GET /plants/{plant_id}/seats: Seats with who sits where. Roles: @any. */
export const listSeats = (plantId: string, query?: { shop_id?: string; group_code?: "A" | "B"; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Seat>> =>
  call<S.Page<S.Seat>>("GET", `/plants/${e(plantId)}/seats`, { query, ...opts });
/** PUT /plants/{plant_id}/seats/{seat_id}/occupant: Put a person on a seat (frees their old seat; passes the area gate). Roles: central, sadmin, mgr, sic, lic, sup. */
export const allocateSeat = (plantId: string, seatId: string, body: S.OccupantInput, opts?: CallOptions): Promise<S.Seat> =>
  call<S.Seat>("PUT", `/plants/${e(plantId)}/seats/${e(seatId)}/occupant`, { body, ...opts });
/** DELETE /plants/{plant_id}/seats/{seat_id}/occupant: Free a seat. Roles: central, sadmin, mgr, sic, lic, sup. */
export const freeSeat = (plantId: string, seatId: string, opts?: CallOptions): Promise<void> =>
  call<void>("DELETE", `/plants/${e(plantId)}/seats/${e(seatId)}/occupant`, { ...opts });
/** POST /plants/{plant_id}/seat-allocations: Apply several allocations at once (auto allocate). Roles: central, sadmin, mgr, sic, lic, sup. */
export const applySeatAllocations = (plantId: string, body: S.SeatAllocationInput, opts?: CallOptions): Promise<S.Seat[]> =>
  call<S.Seat[]>("POST", `/plants/${e(plantId)}/seat-allocations`, { body, ...opts });
/** GET /plants/{plant_id}/seat-allocation-proposals: Proposal to fill open seats of a group. Roles: central, sadmin, mgr, sic, lic, sup. */
export const proposeSeatAllocations = (plantId: string, query: { shop_id: string; group_code: "A" | "B"; }, opts?: CallOptions): Promise<S.AllocationProposal> =>
  call<S.AllocationProposal>("GET", `/plants/${e(plantId)}/seat-allocation-proposals`, { query, ...opts });
/** POST /plants/{plant_id}/shops/{shop_id}/seat-plan-confirmations: Confirm the seat plan of a shop. Roles: central, sadmin, mgr, sic, lic, sup. */
export const confirmSeatPlan = (plantId: string, shopId: string, opts?: CallOptions): Promise<S.SeatPlanConfirmation> =>
  call<S.SeatPlanConfirmation>("POST", `/plants/${e(plantId)}/shops/${e(shopId)}/seat-plan-confirmations`, { ...opts });
/** GET /plants/{plant_id}/employee-skills: Skill matrix: level per person per station. Roles: @any. */
export const listEmployeeSkills = (plantId: string, query?: { shop_id?: string; employee_id?: string; station_code?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.EmployeeSkill>> =>
  call<S.Page<S.EmployeeSkill>>("GET", `/plants/${e(plantId)}/employee-skills`, { query, ...opts });
/** GET /plants/{plant_id}/level-events: Level 3 and 4 changes, newest first. Roles: @any. */
export const listLevelEvents = (plantId: string, query?: { shop_id?: string; employee_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.LevelEvent>> =>
  call<S.Page<S.LevelEvent>>("GET", `/plants/${e(plantId)}/level-events`, { query, ...opts });
/** GET /plants/{plant_id}/alloc-events: Seat allocation history. Roles: @any. */
export const listAllocEvents = (plantId: string, query?: { shop_id?: string; employee_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.AllocEvent>> =>
  call<S.Page<S.AllocEvent>>("GET", `/plants/${e(plantId)}/alloc-events`, { query, ...opts });
/** GET /plants/{plant_id}/placements: OJT placements. Roles: @any. */
export const listPlacements = (plantId: string, query?: { shop_id?: string; status?: "ojt" | "passed" | "stopped"; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Placement>> =>
  call<S.Page<S.Placement>>("GET", `/plants/${e(plantId)}/placements`, { query, ...opts });
/** POST /plants/{plant_id}/placements: Start OJT at a station (needs an L4 and no trainee there). Roles: central, sadmin, mgr, sic, lic, sup. */
export const startOjt = (plantId: string, body: S.PlacementCreate, opts?: CallOptions): Promise<S.Placement> =>
  call<S.Placement>("POST", `/plants/${e(plantId)}/placements`, { body, ...opts });
/** POST /plants/{plant_id}/placements/{placement_id}/stop: Stop an OJT placement. Roles: central, sadmin, mgr, sic, lic, sup. */
export const stopPlacement = (plantId: string, placementId: string, body: S.StopInput, opts?: CallOptions): Promise<S.Placement> =>
  call<S.Placement>("POST", `/plants/${e(plantId)}/placements/${e(placementId)}/stop`, { body, ...opts });
/** POST /plants/{plant_id}/level-change-requests: Ask for a manual level change (approved by the shop manager). Roles: central, lic, sup, sadmin. */
export const requestLevelChange = (plantId: string, body: S.LevelChangeRequestInput, opts?: CallOptions): Promise<S.ChangeResult> =>
  call<S.ChangeResult>("POST", `/plants/${e(plantId)}/level-change-requests`, { body, ...opts });
/** POST /plants/{plant_id}/station-imports: Upload deployment, skill, area and lead files; the server parses and checks them. Roles: central, pctl, sadmin. Caps: masters. */
export const uploadStationFiles = (plantId: string, body: {
    shop_id: string;
    area?: Blob;
    deployment?: Blob;
    skill?: Blob;
    supervisor?: Blob;
    incharge?: Blob;
  }, opts?: CallOptions): Promise<S.StationImport> =>
  call<S.StationImport>("POST", `/plants/${e(plantId)}/station-imports`, { body, form: true, ...opts });
/** GET /plants/{plant_id}/station-imports/{import_id}: Parsed import with checks and station diff. Roles: central, pctl, sadmin. */
export const getStationImport = (plantId: string, importId: string, opts?: CallOptions): Promise<S.StationImport> =>
  call<S.StationImport>("GET", `/plants/${e(plantId)}/station-imports/${e(importId)}`, { ...opts });
/** POST /plants/{plant_id}/station-imports/{import_id}/apply: Load the parsed files (seats, skills, leads). Roles: central, pctl, sadmin. Caps: masters. */
export const applyStationImport = (plantId: string, importId: string, body: S.StationImportApply, opts?: CallOptions): Promise<S.StationImport> =>
  call<S.StationImport>("POST", `/plants/${e(plantId)}/station-imports/${e(importId)}/apply`, { body, ...opts });
/** GET /plants/{plant_id}/station-gaps: Stations short of skilled people, L4 or cover. Roles: @any. */
export const listStationGaps = (plantId: string, query: { shop_id: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.StationGap>> =>
  call<S.Page<S.StationGap>>("GET", `/plants/${e(plantId)}/station-gaps`, { query, ...opts });
/** GET /plants/{plant_id}/station-leads: Line and role leads from the lead files. Roles: @any. */
export const listStationLeads = (plantId: string, query?: { shop_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.StationLead>> =>
  call<S.Page<S.StationLead>>("GET", `/plants/${e(plantId)}/station-leads`, { query, ...opts });
/** GET /plants/{plant_id}/notices: Notices for the caller. Roles: @any. */
export const listNotices = (plantId: string, query?: { shop_id?: string; unread?: boolean; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Notice>> =>
  call<S.Page<S.Notice>>("GET", `/plants/${e(plantId)}/notices`, { query, ...opts });
/** POST /plants/{plant_id}/notice-read-receipts: Mark notices read by the caller. Roles: @any. */
export const markNoticesRead = (plantId: string, body: S.ReadReceiptInput, opts?: CallOptions): Promise<void> =>
  call<void>("POST", `/plants/${e(plantId)}/notice-read-receipts`, { body, ...opts });
/** GET /plants/{plant_id}/activity: Recent activity of a shop. Roles: @any. */
export const listActivity = (plantId: string, query?: { shop_id?: string; cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Activity>> =>
  call<S.Page<S.Activity>>("GET", `/plants/${e(plantId)}/activity`, { query, ...opts });
/** GET /plants/{plant_id}/jobs/{job_name}: Status of a background job (e.g. HR sync last run, joiners waiting). Roles: @any. */
export const getJobStatus = (plantId: string, jobName: string, opts?: CallOptions): Promise<S.JobStatus> =>
  call<S.JobStatus>("GET", `/plants/${e(plantId)}/jobs/${e(jobName)}`, { ...opts });
/** POST /plants/{plant_id}/jobs/{job_name}/runs: Run a background job now (it also runs on its schedule). Roles: central, pctl, sadmin, hr. */
export const runJob = (plantId: string, jobName: string, body: S.JobRunInput, opts?: CallOptions): Promise<S.JobRun> =>
  call<S.JobRun>("POST", `/plants/${e(plantId)}/jobs/${e(jobName)}/runs`, { body, ...opts });
/** GET /plants/{plant_id}/shops: Shops of a plant. Roles: @any. */
export const listShops = (plantId: string, query?: { cursor?: string; limit?: number; }, opts?: CallOptions): Promise<S.Page<S.Shop>> =>
  call<S.Page<S.Shop>>("GET", `/plants/${e(plantId)}/shops`, { query, ...opts });

// A: exam check-in (issue 42)
/** POST /plants/{plant_id}/exam-check-ins: the trainee typed their employee ID (phone: code; desktop: session + emp_no). Roles: self, @evaluator. */
export const checkIn = (plantId: string, body: S.CheckInInput, opts?: CallOptions): Promise<S.CheckIn> =>
  call<S.CheckIn>("POST", `/plants/${e(plantId)}/exam-check-ins`, { body, ...opts });
/** GET /plants/{plant_id}/exam-sessions/{session_id}/check-ins/{employee_id}: waiting / ready / answering / submitted / closed. Roles: self, @evaluator. */
export const getCheckIn = (plantId: string, sessionId: string, employeeId: string, opts?: CallOptions): Promise<S.CheckIn> =>
  call<S.CheckIn>("GET", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/check-ins/${e(employeeId)}`, { ...opts });
/** GET /plants/{plant_id}/exam-sessions/{session_id}/roster: the evaluator's live list. Roles: @evaluator. */
export const getRoster = (plantId: string, sessionId: string, opts?: CallOptions): Promise<S.Roster> =>
  call<S.Roster>("GET", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/roster`, { ...opts });
/** PUT /plants/{plant_id}/exam-sessions/{session_id}/attendance: the roll call (whole present set). Roles: @evaluator. */
export const setAttendance = (plantId: string, sessionId: string, body: S.AttendanceInput, opts?: CallOptions): Promise<S.Roster> =>
  call<S.Roster>("PUT", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/attendance`, { body, ...opts });
/** POST /plants/{plant_id}/exam-sessions/{session_id}/start: the test opens for the people marked present. Roles: @evaluator. */
export const startExamSession = (plantId: string, sessionId: string, opts?: CallOptions): Promise<S.ExamSession> =>
  call<S.ExamSession>("POST", `/plants/${e(plantId)}/exam-sessions/${e(sessionId)}/start`, { ...opts });
// end A: exam check-in

// C: HR check list (issues 31, 32)
/** GET /plants/{plant_id}/hr-reviews: rows the HR sync could not decide. Switch: employees.edit. */
export const listHrReviews = (plantId: string, query?: { status?: "open" | "resolved" | "ignored"; shop_id?: string }, opts?: CallOptions): Promise<{ data: S.HrReview[] }> =>
  call<{ data: S.HrReview[] }>("GET", `/plants/${e(plantId)}/hr-reviews`, { query, ...opts });
/** POST /plants/{plant_id}/hr-reviews/{review_id}/resolve: same person, add as new, or ignore. Switch: employees.edit. */
export const resolveHrReview = (plantId: string, reviewId: string, body: S.HrReviewResolve, opts?: CallOptions): Promise<S.HrReview> =>
  call<S.HrReview>("POST", `/plants/${e(plantId)}/hr-reviews/${e(reviewId)}/resolve`, { body, ...opts });
