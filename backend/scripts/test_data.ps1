# Sample PowerShell script demonstrating authenticated admin operations with Namespace RBAC.
# Prerequisite: start the server with BOOTSTRAP_ADMIN_USERNAME and BOOTSTRAP_ADMIN_PASSWORD set
# (e.g. BOOTSTRAP_ADMIN_USERNAME=admin BOOTSTRAP_ADMIN_PASSWORD=AdminPass123).

$ErrorActionPreference = "Stop"

$auth = Invoke-WebRequest -Uri "http://localhost:3000/users/auth/token" -Method POST -Headers @{ "Content-Type" = "application/json" } -Body '{"username": "testuser", "password": "Cyacad1!"}'
$parsed = $auth.Content | ConvertFrom-Json
$token = $parsed.token
Write-Host "Authenticated as $($parsed.user.username) with roles: $($parsed.user.roles -join ', ')"

$headers = @{
    "Authorization" = "Bearer $token"
    "Content-Type"  = "application/json"
}

# Create a non-admin user (defaults to least-privilege 'cashier' role unless roles are specified)
Invoke-WebRequest -Uri "http://localhost:3000/admin/user/add" -Method POST -Headers $headers -Body '{"username": "testcashier", "email": "cashier@example.com", "password": "TestPassword123", "roles": ["cashier"]}'

# Example: register a custom permission namespace and custom role via /rbac
# Invoke-WebRequest -Uri "http://localhost:3000/rbac/namespaces" -Method POST -Headers $headers -Body '{"name": "reports:sales", "description": "Sales analytics", "actions": ["read", "export"]}'
Invoke-WebRequest -Uri "http://localhost:3000/rbac/roles" -Method POST -Headers $headers -Body '{"name": "sales_analyst", "description": "Read-only sales analyst", "permissions": ["reports:sales:read", "items:read"], "deniedPermissions": [], "inherits": []}'

$testcat1 = Invoke-WebRequest -Uri "http://localhost:3000/admin/category/add" -Method POST -Headers $headers -Body '{"name": "Test Category"}'
$testcatid1 = ($testcat1.Content | ConvertFrom-Json).data.id
$testcat2 = Invoke-WebRequest -Uri "http://localhost:3000/admin/category/add" -Method POST -Headers $headers -Body '{"name": "Test Category 2"}'
$testcatid2 = ($testcat2.Content | ConvertFrom-Json).data.id

$newmenu = [PSCustomObject]@{
    name       = "Test Menu"
    items      = [array]@()
    categories = @(@{ name = "Test Category" }, @{ name = "Test Category 2" })
}

$item1 = [PSCustomObject]@{
    name     = "Test Item 1"
    price    = 9.99
    category = $testcatid1
}

$item2 = [PSCustomObject]@{
    name     = "Test Item 2"
    price    = 19.99
    category = $testcatid2
}

Invoke-WebRequest -Uri "http://localhost:3000/admin/menu/add" -Method POST -Headers $headers -Body ($newmenu | ConvertTo-Json -Depth 3)
Invoke-WebRequest -Uri "http://localhost:3000/admin/items/add" -Method POST -Headers $headers -Body ($item1 | ConvertTo-Json -Depth 3)
Invoke-WebRequest -Uri "http://localhost:3000/admin/items/add" -Method POST -Headers $headers -Body ($item2 | ConvertTo-Json -Depth 3)
