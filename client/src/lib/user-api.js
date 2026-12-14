import axios from 'axios';
import { API_URL, getAuthToken } from './api';

/**
 * User Search and Details API Functions
 */

// Send the same credentials as fetchAPI so protected routes
// (GET /api/users/:id requires auth) stop answering 401 to the search modal.
const authHeaders = () => {
  const token = getAuthToken();
  let branch = null;
  try {
    branch = localStorage.getItem('selectedBranch');
  } catch (e) {
    branch = null;
  }
  return {
    ...(token && { 'x-auth-token': token, Authorization: `Bearer ${token}` }),
    ...(branch && branch !== 'all' && { 'x-branch': branch }),
  };
};

// Search users with query
export const searchUsers = async (query) => {
  try {
    const response = await axios.get(`${API_URL}/users/search`, {
      params: { q: query },
      headers: authHeaders(),
    });
    return Array.isArray(response.data) ? response.data : [];
  } catch (error) {
    console.error('Error searching users:', error);
    return [];
  }
};

// Get detailed user information
export const getUserDetails = async (userId) => {
  try {
    const response = await axios.get(`${API_URL}/users/${userId}`, {
      headers: authHeaders(),
    });
    return response.data || null;
  } catch (error) {
    console.error('Error fetching user details:', error);
    return null;
  }
};

// Get user's tasks
export const getUserTasks = async (userId) => {
  try {
    const response = await axios.get(`${API_URL}/users/${userId}/tasks`, {
      headers: authHeaders(),
    });
    return Array.isArray(response.data) ? response.data : [];
  } catch (error) {
    console.error('Error fetching user tasks:', error);
    // No mock tasks: an empty list is shown instead of invented data.
    return [];
  }
};

// Calculate user statistics
export const calculateUserStats = (tasks) => {
  const total = tasks.length;
  const completed = tasks.filter(task => task.status === 'Completed').length;
  const inProgress = tasks.filter(task => task.status === 'In Progress').length;
  const pending = tasks.filter(task => task.status === 'Pending').length;
  const overdue = tasks.filter(task => {
    const dueDate = new Date(task.dueDate);
    const today = new Date();
    return task.status !== 'Completed' && dueDate < today;
  }).length;

  const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;

  return {
    total,
    completed,
    inProgress,
    pending,
    overdue,
    completionRate
  };
};

// Get user performance metrics
export const getUserPerformance = async (userId) => {
  try {
    const tasks = await getUserTasks(userId);
    const stats = calculateUserStats(tasks);
    
    // Calculate average completion time (mock calculation)
    const completedTasks = tasks.filter(task => task.status === 'Completed');
    const avgCompletionTime = completedTasks.length > 0 ? '2.3 days' : 'N/A';
    
    // Calculate performance score (mock calculation)
    const performanceScore = Math.min(10, (stats.completionRate / 10) + (stats.completed * 0.1));
    
    return {
      ...stats,
      avgCompletionTime,
      performanceScore: Math.round(performanceScore * 10) / 10
    };
  } catch (error) {
    console.error('Error calculating user performance:', error);
    return {
      total: 0,
      completed: 0,
      inProgress: 0,
      pending: 0,
      overdue: 0,
      completionRate: 0,
      avgCompletionTime: 'N/A',
      performanceScore: 0
    };
  }
};
