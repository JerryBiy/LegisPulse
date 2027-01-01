import React, { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useWorkflows } from "@/lib/workflows";
import { api } from "@/api/apiClient";
import {
  getSessionDisplayName,
  useLegislativeSession,
} from "@/lib/LegislativeSessionContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Mail,
  Plus,
  Users,
  FilePenLine,
  Trash2,
  Edit,
  CheckCircle,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export default function EmailLists() {
  const { state, selectedSession, selectedSessionId, isReady } =
    useLegislativeSession();
  const [emailLists, setEmailLists] = useState([]);
  const [trackedBills, setTrackedBills] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingList, setEditingList] = useState(null);
  const { act, pending } = useWorkflows();
  const navigate = useNavigate();
  const [draftError, setDraftError] = useState("");
  const loadRequestRef = useRef(0);
  const scopeKey = `${state}:${selectedSessionId ?? "none"}`;
  const activeScopeRef = useRef(scopeKey);
  activeScopeRef.current = scopeKey;

  const sessionLabel = getSessionDisplayName(selectedSession);

  const loadData = useCallback(async () => {
    const originScope = scopeKey;
    if (activeScopeRef.current !== originScope) return;
    const requestId = ++loadRequestRef.current;

    // Session-specific bill data must disappear before the replacement request
    // completes so the new session is never rendered with the old bill list.
    setTrackedBills([]);
    setDraftError("");

    if (!isReady || !selectedSessionId) {
      setIsLoading(true);
      return;
    }

    setIsLoading(true);
    try {
      const [lists, trackedBillNumbers, bills] = await Promise.all([
        api.entities.EmailList.list("-created_date"),
        api.entities.TrackedBill.getNumbers(selectedSessionId, state),
        api.entities.Bill.list(selectedSessionId, undefined, state),
      ]);

      if (
        requestId !== loadRequestRef.current ||
        activeScopeRef.current !== originScope
      ) {
        return;
      }

      setEmailLists(lists);
      const trackedSet = new Set(trackedBillNumbers);
      setTrackedBills(
        bills.filter((bill) => trackedSet.has(bill.bill_number)),
      );
    } catch (error) {
      if (
        requestId !== loadRequestRef.current ||
        activeScopeRef.current !== originScope
      ) {
        return;
      }
      setDraftError("Unable to load groups or tracked bills. Refresh this page to try again.");
      setTrackedBills([]);
    } finally {
      if (
        requestId === loadRequestRef.current &&
        activeScopeRef.current === originScope
      ) {
        setIsLoading(false);
      }
    }
  }, [isReady, scopeKey, selectedSessionId, state]);

  useEffect(() => {
    loadData();
    return () => {
      loadRequestRef.current += 1;
    };
  }, [loadData]);

  const forList = list => {
    const ids = list.extra?.bill_filters?.[scopeKey];
    return Array.isArray(ids) && ids.length
      ? trackedBills.filter(b => ids.includes(b.bill_number))
      : trackedBills;
  };

  async function draftBillUpdate(list) {
    const bills = forList(list);
    if (!list.is_active || !bills.length || pending) return;
    setDraftError("");
    const body = [
      "Legislative update · " + sessionLabel,
      ...bills.map(b => [
        b.bill_number + " · " + (b.title || "Title unavailable"),
        "Status · " + String(b.status ?? "Unknown").replace(/_/g, " "),
        "Sponsor · " + (b.sponsor || "Unavailable"),
      ].join("\n")),
      "Please check the legislative records for the latest information.",
    ].join("\n\n");
    if (body.length > 40000) {
      setDraftError("This update exceeds 40,000 characters. Edit this list and select fewer tracked bills.");
      return;
    }
    const originScope = scopeKey;
    try {
      const result = await act("email", {
        list_id:list.id,
        title:"Legislative update · " + sessionLabel + " · " + bills.length + " tracked",
        body,
        recipients:list.email_addresses,
      });
      if (originScope === activeScopeRef.current) navigate("/Workspace?review=" + result.id);
    } catch (error) {
      if (originScope === activeScopeRef.current) setDraftError(error.message);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-6xl mx-auto p-6 space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-blue-100 rounded-lg">
              <Mail className="w-6 h-6 text-blue-600" />
            </div>
            <div>
              <h1 className="text-3xl font-bold text-slate-900">Email Lists</h1>
              <p className="text-slate-600 mt-1">
                Manage groups and prepare bill updates for {sessionLabel}. All drafts require review. Delivery is disabled.
              </p>
            </div>
          </div>
          <Button
            onClick={() => setShowCreateModal(true)}
            className="bg-blue-600 hover:bg-blue-700"
          >
            <Plus className="w-4 h-4 mr-2" />
            Create List
          </Button>
        </div>

        {draftError && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-900">{draftError}</p>}

        {/* Stats */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <Card>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-slate-600 text-sm font-medium">
                    Email Lists
                  </p>
                  <p className="text-3xl font-bold text-slate-900 mt-1">
                    {emailLists.length}
                  </p>
                </div>
                <Users className="w-8 h-8 text-blue-500" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-slate-600 text-sm font-medium">
                    Total Contacts
                  </p>
                  <p className="text-3xl font-bold text-slate-900 mt-1">
                    {emailLists.reduce(
                      (sum, list) => sum + list.email_addresses.length,
                      0,
                    )}
                  </p>
                </div>
                <Mail className="w-8 h-8 text-green-500" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-slate-600 text-sm font-medium">
                    Tracked Bills
                  </p>
                  <p className="text-3xl font-bold text-slate-900 mt-1">
                    {trackedBills.length}
                  </p>
                </div>
                <CheckCircle className="w-8 h-8 text-purple-500" />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Email Lists */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {isLoading ? (
            <div className="col-span-full text-center py-12">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
              <p className="mt-4 text-slate-600">Loading email lists...</p>
            </div>
          ) : emailLists.length > 0 ? (
            emailLists.map((list) => (
              <Card key={list.id} className="border border-slate-200">
                <CardHeader>
                  <div className="flex items-start justify-between">
                    <div>
                      <CardTitle className="text-lg">{list.name}</CardTitle>
                      <p className="text-sm text-slate-500 mt-1">
                        {list.description}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={"Edit " + list.name}
                        onClick={() => setEditingList(list)}
                      >
                        <Edit className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={"Delete " + list.name}
                        onClick={async () => {
                          if (!window.confirm("Delete this list? Its existing review copies will no longer be available.")) return;
                          try {
                            await api.entities.EmailList.delete(list.id);
                            loadData();
                          } catch {
                            setDraftError("Unable to delete the list. Please try again.");
                          }
                        }}
                      >
                        <Trash2 className="w-4 h-4 text-red-500" />
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between">
                    <Badge
                      variant="outline"
                      className="flex items-center gap-1"
                    >
                      <Users className="w-3 h-3" />
                      {list.email_addresses.length} contacts
                    </Badge>
                    <Badge
                      variant={list.is_active ? "default" : "secondary"}
                      className={
                        list.is_active ? "bg-green-100 text-green-800" : ""
                      }
                    >
                      {list.is_active ? "Active" : "Inactive"}
                    </Badge>
                  </div>

                  <p className="text-sm text-slate-600">
                    {list.extra?.bill_filters?.[scopeKey]?.length ? "Selected for this session · " + list.extra.bill_filters[scopeKey].join(", ") : "All personally tracked bills in this session"}
                  </p>
                  <Button
                    onClick={() => draftBillUpdate(list)}
                    disabled={pending || !list.is_active || !list.email_addresses.length || !forList(list).length}
                    className="w-full bg-teal-700 hover:bg-teal-800"
                  >
                    <FilePenLine className="w-4 h-4 mr-2" />
                    Draft Bill Update ({forList(list).length} bills)
                  </Button>
                </CardContent>
              </Card>
            ))
          ) : (
            <div className="col-span-full text-center py-12">
              <Mail className="w-12 h-12 text-slate-400 mx-auto mb-4" />
              <h3 className="text-xl font-semibold text-slate-900 mb-2">
                No email lists yet
              </h3>
              <p className="text-slate-600 mb-4">
                Create your first email list to prepare bill updates for review.
              </p>
              <Button
                onClick={() => setShowCreateModal(true)}
                className="bg-blue-600 hover:bg-blue-700"
              >
                <Plus className="w-4 h-4 mr-2" />
                Create Your First List
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Create/Edit Modal */}
      <EmailListModal
        isOpen={showCreateModal || !!editingList}
        onClose={() => {
          setShowCreateModal(false);
          setEditingList(null);
        }}
        editingList={editingList}
        bills={trackedBills}
        scopeKey={scopeKey}
        onSave={loadData}
      />
    </div>
  );
}

function EmailListModal({ isOpen, onClose, editingList, onSave, bills, scopeKey }) {
  const [error, setError] = useState("");
  const [filter, setFilter] = useState([]);
  const [formData, setFormData] = useState({
    name: "",
    description: "",
    email_addresses: [],
    is_active: true,
  });
  const [emailInput, setEmailInput] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    setError("");
    setEmailInput("");
    setFilter(editingList?.extra?.bill_filters?.[scopeKey] || []);
    if (editingList) {
      setFormData(editingList);
    } else {
      setFormData({
        name: "",
        description: "",
        email_addresses: [],
        is_active: true,
      });
    }
  }, [editingList, isOpen, scopeKey]);

  const handleAddEmail = () => {
    const next = emailInput.trim();
    if (!/^[^\s,;@]+@[^\s,;@]+\.[^\s,;@]+$/.test(next) || next.length > 254) {
      setError("Enter a valid email address.");
    } else if (formData.email_addresses.some(address => next.toLowerCase() === address.toLowerCase())) {
      setError("This address is already included.");
    } else {
      setError("");
      setFormData((prev) => ({
        ...prev,
        email_addresses: [...prev.email_addresses, emailInput.trim()],
      }));
      setEmailInput("");
    }
  };

  const handleRemoveEmail = (email) => {
    setFormData((prev) => ({
      ...prev,
      email_addresses: prev.email_addresses.filter((e) => e !== email),
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (emailInput.trim()) {
      setError("Use the plus button to add this address or clear the field.");
      return;
    }
    const extra = editingList?.extra ?? {};
    const payload = { ...formData, extra:{ ...extra, bill_filters:{ ...extra.bill_filters, [scopeKey]:filter } } };
    setIsSubmitting(true);

    try {
      if (editingList) {
        await api.entities.EmailList.update(editingList.id, payload);
      } else {
        await api.entities.EmailList.create(payload);
      }
      onSave();
      onClose();
    } catch (error) {
      setError("Could not save this list. Review the addresses and try again.");
    }
    setIsSubmitting(false);
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editingList ? "Edit Email List" : "Create Email List"}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label htmlFor="name">List Name *</Label>
            <Input
              id="name"
              value={formData.name}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, name: e.target.value }))
              }
              required
            />
          </div>

          <div>
            <Label htmlFor="description">Description</Label>
            <Textarea
              id="description"
              value={formData.description}
              onChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  description: e.target.value,
                }))
              }
              placeholder="Brief description of this email list"
            />
          </div>

          <div>
            <Label>Email Addresses</Label>
            <div className="flex gap-2 mb-2">
              <Input
                aria-label="Email address" placeholder="Enter email address"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                onKeyDown={(e) =>
                  e.key === "Enter" && (e.preventDefault(), handleAddEmail())
                }
              />
              <Button type="button" aria-label="Add email address" onClick={handleAddEmail} variant="outline">
                <Plus className="w-4 h-4" />
              </Button>
            </div>
            {formData.email_addresses.length > 0 && (
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {formData.email_addresses.map((email, index) => (
                  <div
                    key={index}
                    className="flex items-center justify-between p-2 bg-slate-50 rounded"
                  >
                    <span className="text-sm">{email}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={"Remove " + email}
                      onClick={() => handleRemoveEmail(email)}
                      className="h-6 w-6"
                    >
                      <Trash2 className="w-3 h-3" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={formData.is_active} onChange={e => setFormData({ ...formData, is_active:e.target.checked })} />
            Active list
          </label>
          <fieldset>
            <legend className="text-sm font-medium">Tracked bills for this session</legend>
            <p className="my-1 text-xs text-slate-600">Leave all boxes clear to include all personally tracked bills. Other sessions keep their own selection.</p>
            <div className="max-h-36 space-y-1 overflow-y-auto">
              {bills.map(b => <label key={b.bill_number} className="flex items-start gap-2 text-sm">
                <input className="mt-1" type="checkbox" checked={filter.includes(b.bill_number)} onChange={e => setFilter(e.target.checked
                  ? [...filter, b.bill_number] : filter.filter(n => n !== b.bill_number))} />
                {b.bill_number} · {b.title}
              </label>)}
            </div>
            {!!filter.length && <button type="button" className="text-sm text-teal-700 underline" onClick={() => setFilter([])}>Clear filter ({filter.length})</button>}
          </fieldset>
          {error && <p className="text-sm text-red-800" role="alert">{error}</p>}
          <div className="flex justify-end gap-3 pt-4">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                isSubmitting ||
                !formData.name ||
                formData.email_addresses.length === 0
              }
              className="bg-blue-600 hover:bg-blue-700"
            >
              {isSubmitting
                ? "Saving..."
                : editingList
                  ? "Update List"
                  : "Create List"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
