"use client"

import { useEffect, useState } from "react"
import axios from "axios"
import { Loader2, Package, Sparkles } from "lucide-react"
import { API_URL, getAuthToken } from "@/lib/api"
import { fetchAvailableTaskProducts, STANDARD_TASK_PRODUCTS } from "@/lib/taskProducts"
import { useToast } from "@/hooks/use-toast"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"

export function EditTaskProductDialog({ open, onOpenChange, task, onProductUpdated }) {
  const { toast } = useToast()
  const [availableProducts, setAvailableProducts] = useState(STANDARD_TASK_PRODUCTS)
  const [selectedProduct, setSelectedProduct] = useState("BHIV")
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    if (!open || !task) return
    const current = (task.product || task.productId || "BHIV").toString().trim().toUpperCase() || "BHIV"
    setSelectedProduct(current)

    const token = getAuthToken()
    fetchAvailableTaskProducts({ apiUrl: API_URL, token }).then((list) => {
      if (Array.isArray(list) && list.length > 0) {
        const hasCurrent = list.some((p) => p.id === current)
        setAvailableProducts(hasCurrent ? list : [...list, { id: current, name: current }])
      }
    })
  }, [open, task])

  const handleSave = async () => {
    if (!task?._id || !selectedProduct) return
    const normalized = selectedProduct.trim().toUpperCase()
    try {
      setIsSaving(true)
      const token = getAuthToken()
      const res = await axios.put(
        `${API_URL}/tasks/${task._id}`,
        { product: normalized },
        {
          headers: {
            "x-auth-token": token,
            Authorization: `Bearer ${token}`,
          },
        }
      )

      toast({
        title: "Product Context Updated",
        description: `Task assigned to ${normalized} for Parikshak review.`,
      })

      if (onProductUpdated) {
        onProductUpdated(res.data || { ...task, product: normalized })
      }
      onOpenChange(false)
    } catch (error) {
      console.error("Failed to update task product:", error)
      toast({
        title: "Update Failed",
        description: error?.response?.data?.error || "Could not update task product context.",
        variant: "destructive",
      })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px] bg-card text-card-foreground border border-border/70 rounded-2xl shadow-2xl">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
              <Package className="h-4 w-4 text-sky-500" />
            </div>
            <div>
              <DialogTitle className="text-base font-bold">Change Product Context</DialogTitle>
              <DialogDescription className="text-xs">
                Assign the right product so Parikshak evaluates this task with the correct knowledge base.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {task && (
          <div className="space-y-4 py-2">
            <div className="rounded-xl border border-border/60 bg-muted/30 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Badge variant="outline" className="font-mono text-[11px] border-primary/30 text-primary bg-primary/5">
                  {task.task_id || `ID: ${task._id?.slice(-6)?.toUpperCase()}`}
                </Badge>
                <Badge variant="outline" className="text-[11px] border-sky-500/30 text-sky-600 dark:text-sky-400 bg-sky-500/10">
                  Current: {task.product || "BHIV"}
                </Badge>
              </div>
              <p className="text-sm font-medium text-foreground line-clamp-2">{task.title}</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="task-product-select" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Product Context *
              </Label>
              <Select value={selectedProduct} onValueChange={setSelectedProduct}>
                <SelectTrigger id="task-product-select" className="h-10 rounded-xl bg-background/70 border-border/70">
                  <SelectValue placeholder="Select product context" />
                </SelectTrigger>
                <SelectContent className="max-h-[260px]">
                  {availableProducts.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{p.id}</span>
                        {p.name && p.name !== p.id && (
                          <span className="text-xs text-muted-foreground">— {p.name}</span>
                        )}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                <Sparkles className="h-3 w-3 text-emerald-500 shrink-0" />
                Future submissions and Parikshak evaluations on this task will immediately use {selectedProduct}.
              </p>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isSaving}
            className="rounded-xl hover:scale-100"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={handleSave}
            disabled={isSaving || !selectedProduct}
            className="rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white hover:text-white border border-emerald-500/70 font-semibold hover:scale-100"
          >
            {isSaving ? (
              <>
                <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                Saving...
              </>
            ) : (
              "Save Product"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

