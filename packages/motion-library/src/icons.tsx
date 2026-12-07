import type { ComponentType } from 'react';
import {
  BookOpen, Brain, Calendar, Camera, Car, ChartColumn, Check, CircleHelp, Clock, Cloud, Code, Coffee, DollarSign,
  Dumbbell, Flame, Gift, Globe, Heart, House, Laptop, Leaf, Lightbulb, Lock, MapPin, MessageCircle, Mic, Moon,
  Mountain, Music, Phone, Plane, Play, Rocket, Search, Settings, Shield, Sparkles, Star, Sun, Target, ThumbsUp,
  TrendingDown, TrendingUp, TriangleAlert, Trophy, User, Users, Utensils, X, Zap,
} from 'lucide-react';
import type { IconName } from '@vf/contracts';

type IconComponent = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

export const ICONS: Record<IconName, IconComponent> = {
  lightbulb: Lightbulb, check: Check, x: X, star: Star, heart: Heart, rocket: Rocket, target: Target, clock: Clock,
  calendar: Calendar, book: BookOpen, brain: Brain, chart: ChartColumn, trendingUp: TrendingUp,
  trendingDown: TrendingDown, money: DollarSign, users: Users, user: User, mapPin: MapPin, camera: Camera,
  music: Music, mic: Mic, play: Play, sparkles: Sparkles, flame: Flame, zap: Zap, shield: Shield, lock: Lock,
  globe: Globe, sun: Sun, moon: Moon, cloud: Cloud, leaf: Leaf, coffee: Coffee, dumbbell: Dumbbell, home: House,
  car: Car, plane: Plane, phone: Phone, laptop: Laptop, code: Code, message: MessageCircle, alert: TriangleAlert,
  question: CircleHelp, thumbsUp: ThumbsUp, gift: Gift, trophy: Trophy, search: Search, settings: Settings,
  mountain: Mountain, utensils: Utensils,
};
