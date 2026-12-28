{{/* Chart name. */}}
{{- define "skillsense.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/* Fully qualified release name, used as the prefix of every object. */}}
{{- define "skillsense.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "skillsense.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/* Labels shared by every object. */}}
{{- define "skillsense.labels" -}}
helm.sh/chart: {{ include "skillsense.chart" . }}
app.kubernetes.io/name: {{ include "skillsense.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: skillsense
{{- end -}}

{{/*
Selector labels for one component.
Usage: include "skillsense.selectorLabels" (dict "root" . "component" "backend")
*/}}
{{- define "skillsense.selectorLabels" -}}
app.kubernetes.io/name: {{ include "skillsense.name" .root }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{/* All labels for one component. Usage as selectorLabels. */}}
{{- define "skillsense.componentLabels" -}}
{{ include "skillsense.labels" .root }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "skillsense.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- default (include "skillsense.fullname" .) .Values.serviceAccount.name -}}
{{- else -}}
{{- required "serviceAccount.name is required when serviceAccount.create=false" .Values.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{/*
Image reference. An empty tag means the chart's appVersion (release.yml and the main-branch
bundle build the app images with that tag). Refuses "latest" and an empty result.
Usage: include "skillsense.image" (dict "root" . "image" .Values.backend.image)
*/}}
{{- define "skillsense.image" -}}
{{- $tag := toString (default .root.Chart.AppVersion .image.tag) -}}
{{- if or (eq $tag "") (eq $tag "latest") -}}
{{- fail (printf "image %s needs a fixed tag (not empty, not \"latest\")" .image.repository) -}}
{{- end -}}
{{- printf "%s%s:%s" .root.Values.imageRegistry .image.repository $tag -}}
{{- end -}}

{{- define "skillsense.postgresName" -}}
{{- printf "%s-postgres" (include "skillsense.fullname" .) -}}
{{- end -}}

{{/* Database host: explicit value, else the in-chart PostgreSQL Service. */}}
{{- define "skillsense.dbHost" -}}
{{- if .Values.database.host -}}
{{- .Values.database.host -}}
{{- else if .Values.postgres.enabled -}}
{{- include "skillsense.postgresName" . -}}
{{- else -}}
{{- fail "database.host is required when postgres.enabled=false" -}}
{{- end -}}
{{- end -}}

{{/*
Database env for app containers (backend, migrate, hr-sync). DB_PASSWORD comes from the
Secret; DATABASE_URL is assembled by Kubernetes $(VAR) expansion, so it never appears in
the rendered manifest.
*/}}
{{- define "skillsense.dbEnv" -}}
- name: DB_HOST
  value: {{ include "skillsense.dbHost" . | quote }}
- name: DB_PORT
  value: {{ .Values.database.port | quote }}
- name: DB_NAME
  value: {{ .Values.database.name | quote }}
- name: DB_USER
  value: {{ .Values.database.user | quote }}
- name: DB_SSLMODE
  value: {{ .Values.database.sslmode | quote }}
- name: DB_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ .Values.database.existingSecret }}
      key: {{ .Values.database.passwordKey }}
- name: DATABASE_URL
  value: {{ printf "%s://$(DB_USER):$(DB_PASSWORD)@$(DB_HOST):$(DB_PORT)/$(DB_NAME)?sslmode=$(DB_SSLMODE)" .Values.database.driver | quote }}
{{- end -}}

{{/* libpq env for postgres-image containers (pg_isready, pg_dump). */}}
{{- define "skillsense.pgEnv" -}}
- name: PGHOST
  value: {{ include "skillsense.dbHost" . | quote }}
- name: PGPORT
  value: {{ .Values.database.port | quote }}
- name: PGDATABASE
  value: {{ .Values.database.name | quote }}
- name: PGUSER
  value: {{ .Values.database.user | quote }}
- name: PGSSLMODE
  value: {{ .Values.database.sslmode | quote }}
- name: PGPASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ .Values.database.existingSecret }}
      key: {{ .Values.database.passwordKey }}
{{- end -}}

{{/*
Pod securityContext: chart defaults plus the image's own uid/gid.
Usage: include "skillsense.podSecurityContext" (dict "root" . "uid" 10001)
*/}}
{{- define "skillsense.podSecurityContext" -}}
{{- $ctx := deepCopy .root.Values.podSecurityContext -}}
{{- $_ := set $ctx "runAsUser" .uid -}}
{{- $_ := set $ctx "runAsGroup" .uid -}}
{{- $_ := set $ctx "fsGroup" .uid -}}
{{- toYaml $ctx -}}
{{- end -}}

{{- define "skillsense.containerSecurityContext" -}}
{{- toYaml .Values.containerSecurityContext -}}
{{- end -}}

{{/*
Helm hook phases for the migrate Job.
External database: before install and upgrade.
In-chart PostgreSQL: the database is created by the install itself, so the first run is
post-install; upgrades still migrate before the new backend rolls out.
*/}}
{{- define "skillsense.migrateHook" -}}
{{- if .Values.postgres.enabled -}}
post-install,pre-upgrade
{{- else -}}
pre-install,pre-upgrade
{{- end -}}
{{- end -}}

{{/* Shell loop that waits until the database accepts connections. */}}
{{- define "skillsense.waitForDbContainer" -}}
- name: wait-for-db
  image: {{ include "skillsense.image" (dict "root" . "image" .Values.postgres.image) }}
  imagePullPolicy: {{ .Values.imagePullPolicy }}
  command: ["/bin/sh", "-c"]
  args:
    - |
      end=$(( $(date +%s) + {{ int .Values.migrate.waitTimeoutSeconds }} ))
      until pg_isready --timeout=3 >/dev/null 2>&1; do
        if [ "$(date +%s)" -ge "$end" ]; then
          echo "database ${PGHOST}:${PGPORT} not ready after {{ int .Values.migrate.waitTimeoutSeconds }}s" >&2
          exit 1
        fi
        sleep 3
      done
      echo "database ${PGHOST}:${PGPORT} is ready"
  env:
    {{- include "skillsense.pgEnv" . | nindent 4 }}
  securityContext:
    {{- include "skillsense.containerSecurityContext" . | nindent 4 }}
  resources:
    requests:
      cpu: 10m
      memory: 16Mi
    limits:
      cpu: 100m
      memory: 32Mi
{{- end -}}

{{/*
Pod template of a job that runs in the backend image (hr-sync, hr-sync-full, exam-sweep,
result-deadlines). Same env, Secret and security settings as the backend pod.
Usage: include "skillsense.backendJobPod" (dict "root" . "component" "hr-sync"
         "command" .Values.hrSync.command "resources" .Values.hrSync.resources)
*/}}
{{- define "skillsense.backendJobPod" -}}
{{- $root := .root -}}
metadata:
  labels:
    {{- include "skillsense.componentLabels" (dict "root" $root "component" .component) | nindent 4 }}
spec:
  restartPolicy: Never
  serviceAccountName: {{ include "skillsense.serviceAccountName" $root }}
  automountServiceAccountToken: false
  securityContext:
    {{- include "skillsense.podSecurityContext" (dict "root" $root "uid" 10001) | nindent 4 }}
  containers:
    - name: {{ .component }}
      image: {{ include "skillsense.image" (dict "root" $root "image" $root.Values.backend.image) }}
      imagePullPolicy: {{ $root.Values.imagePullPolicy }}
      command:
        {{- toYaml .command | nindent 8 }}
      env:
        {{- include "skillsense.dbEnv" $root | nindent 8 }}
        {{- range $key, $value := $root.Values.backend.env }}
        - name: {{ $key }}
          value: {{ $value | quote }}
        {{- end }}
      envFrom:
        - secretRef:
            name: {{ $root.Values.app.existingSecret }}
      resources:
        {{- toYaml .resources | nindent 8 }}
      securityContext:
        {{- include "skillsense.containerSecurityContext" $root | nindent 8 }}
      volumeMounts:
        - name: tmp
          mountPath: /tmp
  volumes:
    - name: tmp
      emptyDir:
        sizeLimit: 64Mi
{{- end -}}
