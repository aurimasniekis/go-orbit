package obs

import (
	"runtime"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
)

// Metrics holds Prometheus collectors. Label values are bounded enumerations
// (route patterns, status codes, job names, provider kinds, outcomes). User
// ids, raw paths and free text are never labels.
type Metrics struct {
	Registry *prometheus.Registry

	HTTPRequests  *prometheus.CounterVec
	HTTPDuration  *prometheus.HistogramVec
	HTTPInflight  prometheus.Gauge
	Errors        *prometheus.CounterVec
	Jobs          *prometheus.CounterVec
	JobDuration   *prometheus.HistogramVec
	MCPCalls      *prometheus.CounterVec
	EventsPublish *prometheus.CounterVec
	EventsPending prometheus.Gauge
	EventsFailed  prometheus.Gauge
	AuthEvents    *prometheus.CounterVec
}

// NewMetrics registers collectors on a fresh registry.
func NewMetrics(version string) *Metrics {
	reg := prometheus.NewRegistry()
	reg.MustRegister(collectors.NewGoCollector(), collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}))
	build := prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "orbit_build_info", Help: "Build information; always 1.",
	}, []string{"version", "goversion"})
	build.WithLabelValues(version, runtime.Version()).Set(1)
	m := &Metrics{
		Registry: reg,
		HTTPRequests: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "orbit_http_requests_total", Help: "HTTP requests by route pattern, method and status code.",
		}, []string{"route", "method", "status"}),
		HTTPDuration: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name: "orbit_http_request_duration_seconds", Help: "HTTP request duration by route pattern and method.",
			Buckets: []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10},
		}, []string{"route", "method"}),
		HTTPInflight: prometheus.NewGauge(prometheus.GaugeOpts{
			Name: "orbit_http_inflight_requests", Help: "HTTP requests currently being served.",
		}),
		Errors: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "orbit_errors_total", Help: "Errors returned to clients by stable error kind.",
		}, []string{"kind"}),
		Jobs: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "orbit_jobs_total", Help: "Background job runs by job and outcome.",
		}, []string{"job", "outcome"}),
		JobDuration: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name: "orbit_job_duration_seconds", Help: "Background job run duration by job.",
			Buckets: []float64{0.01, 0.1, 0.5, 1, 5, 15, 60, 300},
		}, []string{"job"}),
		MCPCalls: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "orbit_mcp_tool_calls_total", Help: "MCP tool calls by tool and outcome.",
		}, []string{"tool", "outcome"}),
		EventsPublish: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "orbit_events_published_total", Help: "Event publish attempts by outcome (published, failed, retry).",
		}, []string{"outcome"}),
		EventsPending: prometheus.NewGauge(prometheus.GaugeOpts{
			Name: "orbit_events_pending", Help: "Outbox events waiting to be published.",
		}),
		EventsFailed: prometheus.NewGauge(prometheus.GaugeOpts{
			Name: "orbit_events_failed", Help: "Outbox events that exhausted their publish attempts.",
		}),
		AuthEvents: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "orbit_auth_events_total", Help: "Authentication events by kind and outcome.",
		}, []string{"kind", "outcome"}),
	}
	reg.MustRegister(build, m.HTTPRequests, m.HTTPDuration, m.HTTPInflight, m.Errors, m.Jobs, m.JobDuration,
		m.MCPCalls, m.EventsPublish, m.EventsPending, m.EventsFailed,
		m.AuthEvents)
	return m
}
