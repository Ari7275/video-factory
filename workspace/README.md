# workspace/

Local application data. Everything here except this file is git-ignored.

- `db/`: SQLite database (`video-factory.sqlite`)
- `models/`: Whisper models (`ggml-<model>.bin`)
- `projects/<projectId>/`: source media, cached stage outputs, versions and job logs
- `music/<mood>/`: optional background-music library (`calm`, `uplifting`, `focused`, `energetic`); mp3, m4a or wav files
- `cache/`: Remotion bundles
- `tmp/`: uploads in progress, Codex scratch directories, smoke-test workspaces

Override the location with `VF_WORKSPACE=/path/to/dir`.
