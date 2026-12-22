import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Search, User, Clock, CheckCircle, Calendar, X, Briefcase, Mail, Loader2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { searchUsers } from '@/lib/user-api';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/dateFormat';

export function EnhancedSearch({ onUserSelect }) {
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [hasSearched, setHasSearched] = useState(false);
  const [dropdownPos, setDropdownPos] = useState(null);
  const searchRef = useRef(null);
  const suggestionsRef = useRef(null);
  const itemRefs = useRef([]);

  // The results panel is portaled to document.body and pinned under the input
  // with fixed coordinates. Rendering it inside the header made it a victim of
  // the header's stacking context (z-20 ceiling) and its backdrop-blur layer,
  // so the panel's top was painted over / clipped and only part of it showed.
  // Measuring the input keeps the panel attached no matter where it lives.
  // Additionally, we ensure the panel has proper z-index and overflow handling.
  useLayoutEffect(() => {
    if (!isOpen) {
      setDropdownPos(null);
      return undefined;
    }
    const measure = () => {
      const el = searchRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      // The panel is `position: fixed`, so its offsets are viewport-relative:
      // adding window.scrollX/Y here pushed the panel off-screen by exactly the
      // scroll amount (most visible horizontally, which read as "the dropdown is
      // too wide / runs off the screen").
      const margin = 8;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      // Never wider than the space actually available to the right of the input.
      const width = Math.round(
        Math.min(Math.max(rect.width, 260), Math.max(240, viewportWidth - margin * 2))
      );
      let left = Math.round(rect.left);
      if (left + width > viewportWidth - margin) {
        left = viewportWidth - margin - width;
      }
      if (left < margin) left = margin;
      const top = Math.round(rect.bottom + 12);
      setDropdownPos({
        top,
        left,
        width,
        // Clamp so the panel can never spill past the bottom of the viewport.
        maxHeight: Math.round(Math.max(240, viewportHeight - top - margin))
      });
    };
    measure();
    // Re-measure on resize and on ANY scroll (capture phase catches the
    // scrolling ancestors of the header, not just the window).
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [isOpen]);

  // Search users function
  const handleSearchUsers = async (query) => {
    if (!query.trim()) {
      setSuggestions([]);
      setHasSearched(false);
      setIsOpen(false);
      return;
    }

    setLoading(true);
    setHasSearched(false);
    try {
      const results = await searchUsers(query);
      setSuggestions(results);
      setHasSearched(true);
      setSelectedIndex(-1);
      setIsOpen(true); // Always open when results come back
    } catch (error) {
      console.error('Error searching users:', error);
      setSuggestions([]);
      setHasSearched(true);
      setIsOpen(true); // Keep open to show "no results"
    } finally {
      setLoading(false);
    }
  };

  // Debounced search
  useEffect(() => {
    const timer = setTimeout(() => {
      handleSearchUsers(searchQuery);
    }, 300);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Handle input change
  const handleInputChange = (e) => {
    const value = e.target.value;
    setSearchQuery(value);
    if (value.trim().length > 0) {
      setLoading(true);
      setIsOpen(true);
    } else {
      setLoading(false);
      setIsOpen(false);
      setSuggestions([]);
      setHasSearched(false);
    }
  };

  // Handle user selection
  const handleUserSelect = useCallback((user) => {
    setSearchQuery('');
    setIsOpen(false);
    setSuggestions([]);
    setSelectedIndex(-1);
    setHasSearched(false);
    onUserSelect(user);
  }, [onUserSelect]);

  // Clear search
  const handleClearSearch = () => {
    setSearchQuery('');
    setIsOpen(false);
    setSuggestions([]);
    setSelectedIndex(-1);
    setHasSearched(false);
  };

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (!isOpen || suggestions.length === 0) return;

      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          setSelectedIndex(prev => 
            prev < suggestions.length - 1 ? prev + 1 : prev
          );
          break;
        case 'ArrowUp':
          e.preventDefault();
          setSelectedIndex(prev => prev > 0 ? prev - 1 : -1);
          break;
        case 'Enter':
          e.preventDefault();
          if (selectedIndex >= 0 && suggestions[selectedIndex]) {
            handleUserSelect(suggestions[selectedIndex]);
          }
          break;
        case 'Escape':
          setIsOpen(false);
          setSelectedIndex(-1);
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, suggestions, selectedIndex, handleUserSelect]);

  // Scroll selected item into view
  useEffect(() => {
    if (selectedIndex >= 0 && itemRefs.current[selectedIndex]) {
      itemRefs.current[selectedIndex].scrollIntoView({
        block: 'nearest',
        behavior: 'smooth'
      });
    }
  }, [selectedIndex]);

  // Handle click outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (
        searchRef.current &&
        !searchRef.current.contains(event.target) &&
        suggestionsRef.current &&
        !suggestionsRef.current.contains(event.target)
      ) {
        setIsOpen(false);
        setSelectedIndex(-1);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Calculate completion rate color
  const getCompletionRateColor = (rate) => {
    if (rate >= 90) return 'text-emerald-500 dark:text-emerald-400';
    if (rate >= 75) return 'text-amber-500 dark:text-amber-400';
    return 'text-rose-500 dark:text-rose-400';
  };

  // Highlight matching text
  // The query is user input: it must be escaped before it becomes a RegExp,
  // otherwise characters like ( [ * + ? \ throw during render and take the
  // whole app down through the error boundary.
  const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const highlightMatch = (text, query) => {
    if (typeof text !== 'string' || !query || !query.trim()) return text;
    try {
      const parts = text.split(new RegExp(`(${escapeRegExp(query)})`, 'gi'));
      return parts.map((part, index) => 
        part.toLowerCase() === query.toLowerCase() ? (
          <mark key={index} className="bg-primary/20 text-primary font-semibold rounded px-0.5">
            {part}
          </mark>
        ) : part
      );
    } catch (error) {
      console.error('Highlight failed:', error);
      return text;
    }
  };

  return (
    <div className="search-container relative w-full flex-1 hidden md:flex group" ref={searchRef}>
      {/* Search / Loading Icon */}
      {loading && isOpen ? (
        <Loader2
          data-spinner="true"
          className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-primary animate-spin z-10 pointer-events-none"
        />
      ) : (
        <Search
          className={cn(
            "absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 transition-colors duration-200 z-10 pointer-events-none",
            searchQuery
              ? "text-primary"
              : "text-muted-foreground group-focus-within:text-primary"
          )}
        />
      )}

      {/* Search Input (type="text" avoids browser's native blue clear button alongside our X button) */}
      <Input
        type="text"
        role="searchbox"
        name="global-user-search"
        autoComplete="off"
        aria-autocomplete="list"
        aria-label="Search users, tasks, departments"
        placeholder="Search users, tasks, departments..."
        className={cn(
          "w-full pl-10 h-11 rounded-xl transition-all duration-200 text-sm font-medium placeholder:text-muted-foreground/70",
          "bg-background/90 dark:bg-card/70 backdrop-blur-md",
          "border border-border hover:border-primary/40 focus-visible:border-primary/60",
          "shadow-sm focus-visible:shadow-md focus-visible:ring-2 focus-visible:ring-primary/20 focus-visible:ring-offset-0",
          searchQuery ? "pr-10 border-primary/50" : "pr-4"
        )}
        value={searchQuery}
        onChange={handleInputChange}
        onFocus={() => searchQuery.trim() && setIsOpen(true)}
      />

      {/* Single Clear Button */}
      {searchQuery && (
        <button
          type="button"
          onClick={handleClearSearch}
          aria-label="Clear search"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors z-10"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}

      {/* Search Suggestions Dropdown (portaled to document.body) */}
      {isOpen && dropdownPos && createPortal(
        <Card
          ref={suggestionsRef}
          style={{
            position: 'fixed',
            top: dropdownPos.top,
            left: dropdownPos.left,
            width: dropdownPos.width,
            maxHeight: dropdownPos.maxHeight || '32rem',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column'
          }}
          className={cn(
            "w-auto z-[9999]",
            "bg-popover/98 backdrop-blur-xl",
            "border border-border",
            "shadow-[0_20px_50px_-12px_rgba(0,0,0,0.22)] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)]",
            "rounded-2xl overflow-hidden",
            "animate-in fade-in slide-in-from-top-1 duration-150"
          )}
        >
          {/* Loading State */}
          {loading && (
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-center gap-3 py-2">
                <div className="relative h-9 w-9 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center">
                  <Loader2 data-spinner="true" className="h-4 w-4 text-primary animate-spin" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-foreground">Searching workspace...</p>
                  <p className="text-xs text-muted-foreground">Finding matching people and roles</p>
                </div>
              </div>
              <div className="space-y-2">
                {[0, 1].map((idx) => (
                  <div key={idx} className="flex items-center gap-3 p-3 rounded-xl border border-border/60 bg-muted/30 animate-pulse">
                    <div className="h-10 w-10 rounded-full bg-muted shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3.5 w-36 rounded bg-muted" />
                      <div className="h-3 w-52 rounded bg-muted/70" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Results */}
          {!loading && suggestions.length > 0 && (
            <div className="flex flex-col min-h-0 flex-1">
              {/* Header */}
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-border/70 bg-muted/30 shrink-0">
                <div className="flex items-center gap-2">
                  <User className="h-3.5 w-3.5 text-primary" />
                  <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                    Users Found
                  </span>
                </div>
                <Badge variant="secondary" className="text-[11px] font-semibold px-2.5 py-0.5 bg-primary/10 text-primary border border-primary/20">
                  {suggestions.length} {suggestions.length === 1 ? 'result' : 'results'}
                </Badge>
              </div>

              {/* User List */}
              <div
                className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-1.5"
                style={{ maxHeight: dropdownPos.maxHeight ? dropdownPos.maxHeight - 88 : '26rem' }}
              >
                {suggestions.map((user, index) => {
                  if (!user || typeof user.name !== 'string' || !user.name.trim()) return null;

                  const isSelected = index === selectedIndex;
                  const deptName = user.department?.name || user.department || 'General';

                  return (
                    <div
                      key={user._id || user.id}
                      ref={el => itemRefs.current[index] = el}
                      onClick={() => handleUserSelect(user)}
                      className={cn(
                        "flex items-center gap-3.5 p-3 rounded-xl cursor-pointer transition-colors duration-150 border group/item",
                        isSelected
                          ? "bg-primary/10 border-primary/40 shadow-sm"
                          : "border-transparent hover:bg-muted/60 hover:border-border/70"
                      )}
                    >
                      {/* Avatar */}
                      <Avatar className={cn(
                        "h-11 w-11 shrink-0 ring-2 transition-colors",
                        isSelected ? "ring-primary/60" : "ring-border group-hover/item:ring-primary/40"
                      )}>
                        <AvatarImage src={user.avatar} alt={user.name} />
                        <AvatarFallback className="gradient-primary text-primary-foreground font-bold text-xs">
                          {user.name.split(' ').map(n => n[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()}
                        </AvatarFallback>
                      </Avatar>

                      {/* User Info */}
                      <div className="flex-1 min-w-0 space-y-1.5">
                        {/* Line 1: Name + Role + Dept */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <h4 className={cn(
                              "font-semibold text-sm truncate transition-colors",
                              isSelected ? "text-primary" : "text-foreground group-hover/item:text-primary"
                            )}>
                              {highlightMatch(user.name, searchQuery)}
                            </h4>
                            <Badge
                              variant="outline"
                              className="text-[10px] shrink-0 px-2 py-0 font-semibold border-primary/25 bg-primary/10 text-primary capitalize"
                            >
                              {user.role || 'User'}
                            </Badge>
                          </div>

                          <Badge
                            variant="outline"
                            className="shrink-0 text-[11px] px-2.5 py-0.5 bg-muted/70 text-muted-foreground border-border font-medium"
                          >
                            <Briefcase className="h-3 w-3 mr-1 text-primary/80" />
                            <span className="truncate max-w-[130px]">{deptName}</span>
                          </Badge>
                        </div>

                        {/* Line 2: Email + Joined */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                          {user.email && (
                            <span className="flex items-center gap-1 min-w-0">
                              <Mail className="h-3 w-3 shrink-0" />
                              <span className="truncate">{user.email}</span>
                            </span>
                          )}
                          <span className="flex items-center gap-1 whitespace-nowrap">
                            <Calendar className="h-3 w-3 shrink-0" />
                            <span>Joined {formatDate(user.joinDate || user.createdAt)}</span>
                          </span>
                        </div>

                        {/* Line 3: Compact Metrics + Open hint */}
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <div className="flex items-center gap-2 text-[11px]">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-muted/60 border border-border/60">
                              <CheckCircle className="h-3 w-3 text-muted-foreground" />
                              <span className="text-muted-foreground">Completion:</span>
                              <span className={cn("font-bold tabular-nums", getCompletionRateColor(user.completionRate))}>
                                {Number.isFinite(user.completionRate) ? user.completionRate : 0}%
                              </span>
                            </span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-500/10 border border-blue-500/20 text-blue-600 dark:text-blue-400 font-semibold tabular-nums">
                              <Clock className="h-3 w-3" />
                              {user.activeTasks ?? 0} active
                            </span>
                          </div>

                          <span className={cn(
                            "text-[11px] font-medium text-primary transition-opacity flex items-center gap-1",
                            isSelected ? "opacity-100" : "opacity-0 group-hover/item:opacity-100"
                          )}>
                            Open <kbd className="px-1.5 py-0.5 text-[10px] rounded bg-primary/15 border border-primary/25 font-bold">↵</kbd>
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                }).filter(Boolean)}
              </div>

              {/* Footer Hint */}
              <div className="bg-muted/40 border-t border-border/70 px-4 py-2 shrink-0">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <div className="flex items-center gap-1.5">
                    <kbd className="px-1.5 py-0.5 bg-background rounded text-[10px] font-bold border border-border">↑</kbd>
                    <kbd className="px-1.5 py-0.5 bg-background rounded text-[10px] font-bold border border-border">↓</kbd>
                    <span>Navigate</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <kbd className="px-1.5 py-0.5 bg-primary/10 text-primary rounded text-[10px] font-bold border border-primary/30">↵</kbd>
                    <span>Select</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <kbd className="px-1.5 py-0.5 bg-background rounded text-[10px] font-bold border border-border">Esc</kbd>
                    <span>Close</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Empty State */}
          {!loading && hasSearched && suggestions.length === 0 && (
            <div className="p-8 text-center">
              <div className="flex flex-col items-center justify-center gap-3.5">
                <div className="h-12 w-12 rounded-2xl bg-muted/70 flex items-center justify-center border border-border">
                  <Search className="h-5 w-5 text-muted-foreground" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-bold text-foreground">No results found</p>
                  <p className="text-xs text-muted-foreground max-w-xs">
                    No users matched "<span className="font-semibold text-foreground">{searchQuery}</span>"
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                  {['Name', 'Email', 'Department', 'Role'].map((tag) => (
                    <Badge key={tag} variant="outline" className="text-[11px] px-2.5 py-0.5 bg-muted/40 border-border">
                      {tag}
                    </Badge>
                  ))}
                </div>
              </div>
            </div>
          )}
        </Card>,
        document.body
      )}
    </div>
  );
}
