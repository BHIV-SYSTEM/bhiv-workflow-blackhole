"use client"

import { useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card"
import { Button } from "../ui/button"
import { Sparkles, Loader2 } from "lucide-react"
import { useNavigate } from "react-router-dom"
import { api } from "../../lib/api"

export function AIInsights() {
  const navigate = useNavigate()
  const [insights, setInsights] = useState([])
  const [isLoading, setIsLoading] = useState(false)

  const fetchInsights = async () => {
    try {
      setIsLoading(true)
      const data = await api.ai.getInsights()
      setInsights(data.insights || [])
    } catch (error) {
      console.error("Error fetching AI insights:", error)
      setInsights([
        "Marketing team has 3 tasks at risk of delay",
        "Sales team is overloaded with high-priority tasks",
        "Task dependencies in Operations need review",
        "Resource reallocation recommended for Project X",
      ])
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <Card className="h-full flex flex-col bg-card border-border/70 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          AI Insights
        </CardTitle>
        <CardDescription>AI-powered workflow optimization</CardDescription>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col justify-between gap-4">
        {insights.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center py-6 px-3 rounded-xl bg-muted/30 border border-border/50">
            <div className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center mb-3">
              <Sparkles className="h-5 w-5" />
            </div>
            <p className="text-sm text-muted-foreground mb-4 max-w-[240px]">
              Generate real-time recommendations for bottlenecks and workload balance.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={fetchInsights}
              disabled={isLoading}
              className="w-full max-w-[220px] h-9"
            >
              {isLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" data-spinner="true" />
              ) : (
                <Sparkles className="mr-2 h-4 w-4 text-primary" />
              )}
              {isLoading ? "Generating..." : "Load AI Insights"}
            </Button>
          </div>
        ) : (
          <ul className="space-y-2.5 flex-1">
            {insights.map((insight, index) => (
              <li key={index} className="flex items-start gap-2.5 text-sm p-2.5 rounded-lg bg-muted/30 border border-border/50">
                <div className="rounded-full bg-primary/10 p-1 mt-0.5 shrink-0">
                  <Sparkles className="h-3 w-3 text-primary" />
                </div>
                <span className="text-foreground/90 leading-snug">{insight}</span>
              </li>
            ))}
          </ul>
        )}

        <Button
          size="sm"
          className="w-full h-9 gradient-primary text-primary-foreground shadow-sm hover:opacity-95 transition-opacity"
          onClick={() => navigate("/optimization")}
        >
          <Sparkles className="mr-2 h-4 w-4" />
          View All Insights
        </Button>
      </CardContent>
    </Card>
  )
}
