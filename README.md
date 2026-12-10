# AMS: Admission Test Management System, Daffodil International University

The complete source code of AMS in one repository .

| Folder | What it is | Built with |
|---|---|---|
| `ams-backend` | API, database models, admission logic and the proctoring API | Django, Django REST Framework, PostgreSQL |
| `ams-admin-frontend` | Admin panel | React, Vite |
| `ams-student-portal` | Student exam portal | Next.js |
| `ams-proctoring` | Exam proctoring: webcam checks, page lock and flags | TypeScript, MediaPipe |

The built proctoring script is already in `ams-student-portal/public/proctoring`.

## Run locally (Windows)

Needs Python 3.14, Node.js 24 and a PostgreSQL database.

Backend:

```powershell
cd ams-backend
py -3.14 -m venv venv
venv\Scripts\python.exe -m pip install -r requirements.txt
$env:DATABASE_URL = "postgresql://USER:PASSWORD@127.0.0.1:5432/DATABASE"
$env:DEBUG = "True"
cd amsapp
..\venv\Scripts\python.exe manage.py migrate
..\venv\Scripts\python.exe manage.py runserver 127.0.0.1:8001
```

Admin panel:

```powershell
cd ams-admin-frontend
npm ci
$env:VITE_API_URL = "http://localhost:8001"
npx vite --port 5174
```

Student portal:

```powershell
cd ams-student-portal
npm ci
$env:NEXT_PUBLIC_API_URL = "http://localhost:8001/api"
npx next dev -p 3001
```

Passwords and user data are not included in this repository.
