# PowerShell script to install dependencies and run both frontend and backend

# Set the project root path
$projectRoot = $PSScriptRoot

# Backend setup
Write-Host "Installing backend dependencies..."
cd "$projectRoot\backend"
npm install

Write-Host "Starting backend server..."
Start-Job -ScriptBlock {
    param($backendPath)
    cd $backendPath
    npm start
} -ArgumentList "$projectRoot\backend" | Out-Null

# Frontend setup
Write-Host "Installing frontend dependencies..."
cd "$projectRoot"
npm install

Write-Host "Starting frontend development server..."
npm start