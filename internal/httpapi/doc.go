// Package httpapi exposes the domain services through the Management API.
// Handlers only translate HTTP to service calls; validation, authorisation
// rules beyond the operation permission, audit and events live in the services
// so HTTP and MCP behave identically.
package httpapi
