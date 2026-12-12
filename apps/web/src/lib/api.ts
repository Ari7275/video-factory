import type {
  AiEditPlan,
  AppSettings,
  AppSettingsUpdate,
  CreateProject,
  EditingPlanDto,
  GenerateRequest,
  GenerationSettings,
  HealthReport,
  JobDto,
  JobEvent,
  ManualPlanRequestDto,
  ProjectDetailDto,
  ProjectSummaryDto,
  StudioBrief,
  StudioPlan,
  StudioPlanDto,
  SpeechPreviewRequest,
  SpeechStatusDto,
  StudioStateDto,
  Timeline,
  TranscriptDto,
  VersionDto,
  AccountQuotaDto,
  UsageSummaryDto,
} from '@vf/contracts';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const msg = Array.isArray(data?.message) ? data.message.join(', ') : (data?.message ?? res.statusText);
    const issues = data?.issues?.map((i: { path: string; message: string }) => `${i.path}: ${i.message}`).join('; ');
    throw new ApiError(issues ? `${msg} — ${issues}` : msg, res.status, data);
  }
  return data as T;
}

export interface GeneratedAsset {
  id: string;
  stage: string;
  kind: string;
  name: string;
  path: string | null;
  metadata: Record<string, unknown> | null;
}

export interface ModelDownloadState {
  model: string | null;
  status: 'idle' | 'downloading' | 'done' | 'failed';
  progress: number;
  error: string | null;
}

export const api = {
  health: () => request<HealthReport>('GET', '/api/health'),
  settings: () => request<AppSettings>('GET', '/api/settings'),
  updateSettings: (patch: AppSettingsUpdate) => request<AppSettings>('PUT', '/api/settings', patch),
  modelDownload: () => request<ModelDownloadState>('GET', '/api/health/model-download'),
  startModelDownload: (model: string) => request<ModelDownloadState>('POST', '/api/health/model-download', { model }),

  projects: () => request<ProjectSummaryDto[]>('GET', '/api/projects'),
  project: (id: string) => request<ProjectDetailDto>('GET', `/api/projects/${id}`),
  createProject: (input: CreateProject) => request<ProjectDetailDto>('POST', '/api/projects', input),
  updateProject: (id: string, patch: { name?: string; instructions?: string; settings?: Partial<GenerationSettings> }) =>
    request<ProjectDetailDto>('PATCH', `/api/projects/${id}`, patch),
  deleteProject: (id: string) => request<void>('DELETE', `/api/projects/${id}`),
  generate: (id: string, req: GenerateRequest) => request<JobDto>('POST', `/api/projects/${id}/generate`, req),
  studio: (id: string) => request<StudioStateDto>('GET', `/api/projects/${id}/studio`),
  saveStudio: (id: string, brief: StudioBrief) => request<StudioStateDto>('PUT', `/api/projects/${id}/studio`, brief),
  generateStudio: (id: string) => request<JobDto>('POST', `/api/projects/${id}/studio/generate`),
  studioPlan: (versionId: string) => request<StudioPlanDto>('GET', `/api/versions/${versionId}/studio-plan`),
  saveStudioPlan: (versionId: string, plan: StudioPlan) => request<JobDto>('PUT', `/api/versions/${versionId}/studio-plan`, { plan }),
  /** New version from the saved (or given) storyboard. Never calls an AI model. */
  rerenderStudio: (versionId: string, review: 'none' | 'deterministic', plan?: StudioPlan) =>
    request<JobDto>('POST', `/api/versions/${versionId}/studio/rerender`, plan ? { review, plan } : { review }),
  revise: (id: string, instructions: string, baseVersionId?: string) =>
    request<JobDto>('POST', `/api/projects/${id}/revisions`, { instructions, baseVersionId }),
  transcript: (id: string, versionId?: string) =>
    request<TranscriptDto>('GET', `/api/projects/${id}/transcript${versionId ? `?versionId=${versionId}` : ''}`),
  updateTranscript: (id: string, words: { i: number; text: string }[], rerender: boolean) =>
    request<{ transcript: TranscriptDto; job: JobDto | null }>('PUT', `/api/projects/${id}/transcript`, { words, rerender }),

  version: (id: string) => request<VersionDto>('GET', `/api/versions/${id}`),
  plan: (versionId: string) => request<EditingPlanDto>('GET', `/api/versions/${versionId}/plan`),
  timeline: (versionId: string) => request<Timeline>('GET', `/api/versions/${versionId}/timeline`),
  assets: (versionId: string) => request<GeneratedAsset[]>('GET', `/api/versions/${versionId}/assets`),
  importPlan: (versionId: string, plan: AiEditPlan | unknown, opts: { settings?: Partial<GenerationSettings>; note?: string } = {}) =>
    request<JobDto>('POST', `/api/versions/${versionId}/plan`, { plan, ...opts }),
  manualPrompt: (versionId: string) => request<ManualPlanRequestDto>('GET', `/api/versions/${versionId}/manual-prompt`),

  job: (id: string) => request<JobDto>('GET', `/api/jobs/${id}`),
  jobLogs: (id: string) => request<Extract<JobEvent, { type: 'log' }>[]>('GET', `/api/jobs/${id}/logs`),
  cancelJob: (id: string) => request<JobDto>('POST', `/api/jobs/${id}/cancel`),
  retryJob: (id: string) => request<JobDto>('POST', `/api/jobs/${id}/retry`),
  accountUsage: () => request<AccountQuotaDto>('GET', '/api/usage/account'),
  usage: (from?: string, to?: string) => request<UsageSummaryDto>('GET', `/api/usage${from || to ? `?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}` : ''}`),
  speechStatus: () => request<SpeechStatusDto>('GET', '/api/speech'),
  previewSpeech: async (body: SpeechPreviewRequest) => {
    const res = await fetch('/api/speech/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new ApiError(data?.message ?? res.statusText, res.status, data);
    }
    return URL.createObjectURL(await res.blob());
  },
};

/** Uploads with progress reporting (fetch has no upload progress). */
export function uploadStudioAsset(projectId: string, file: File, role: 'source' | 'narration' | 'music', onProgress: (f: number) => void): Promise<StudioStateDto> {
  return uploadForm<StudioStateDto>(`/api/projects/${projectId}/assets?role=${role}`, file, onProgress);
}

export function uploadSource(projectId: string, file: File, onProgress: (f: number) => void): Promise<ProjectDetailDto> {
  return uploadForm<ProjectDetailDto>(`/api/projects/${projectId}/source`, file, onProgress);
}

function uploadForm<T>(url: string, file: File, onProgress: (f: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data: { message?: string } | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* non-JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
      else reject(new ApiError(data?.message ?? `Upload failed (${xhr.status})`, xhr.status));
    };
    xhr.onerror = () => reject(new ApiError('Network error during upload', 0));
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}
